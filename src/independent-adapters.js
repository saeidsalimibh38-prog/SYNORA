import { createHash } from "node:crypto";
import pg from "pg";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { IdempotencyStore } from "./worker.js";

const { Pool } = pg;
let pool;
let schemaPromise;
let s3;

function db() {
  if (!process.env.DATABASE_URL) {
    const error = new Error("PostgreSQL storage is not configured. Set DATABASE_URL.");
    error.status = 503;
    throw error;
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
      max: Number(process.env.PGPOOL_MAX || 8),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      statement_timeout: 30000
    });
  }
  return pool;
}

function objectStore() {
  const { S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) return null;
  if (!s3) {
    s3 = new S3Client({
      endpoint: S3_ENDPOINT,
      region: process.env.S3_REGION || "auto",
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== "false",
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY }
    });
  }
  return { client: s3, bucket: S3_BUCKET };
}

async function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = db().query(`
      CREATE TABLE IF NOT EXISTS synora_kv (
        key TEXT PRIMARY KEY,
        value_type TEXT NOT NULL CHECK (value_type IN ('text','binary')),
        value_text TEXT,
        value_bytes BYTEA,
        s3_key TEXT,
        expires_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS synora_kv_expiry_idx ON synora_kv(expires_at);
      CREATE INDEX IF NOT EXISTS synora_kv_prefix_idx ON synora_kv(key text_pattern_ops);
      CREATE TABLE IF NOT EXISTS synora_durable_state (
        scope_key TEXT NOT NULL,
        state_key TEXT NOT NULL,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY(scope_key, state_key)
      );
      CREATE TABLE IF NOT EXISTS synora_rate_limits (
        rate_key TEXT PRIMARY KEY,
        window_started_at TIMESTAMPTZ NOT NULL,
        request_count INTEGER NOT NULL
      );
    `).catch(error => { schemaPromise = null; throw error; });
  }
  await schemaPromise;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) return new Uint8Array(value);
  throw new TypeError("SYNORA KV only accepts text or binary values.");
}

function arrayBuffer(bytes) {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

class PostgresKV {
  async get(key, type = "text") {
    await ensureSchema();
    const result = await db().query(
      "SELECT value_type,value_text,value_bytes,s3_key,expires_at FROM synora_kv WHERE key=$1",
      [String(key)]
    );
    const row = result.rows[0];
    if (!row) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      await this.delete(key);
      return null;
    }
    let value;
    if (row.value_type === "text") value = row.value_text ?? "";
    else {
      let bytes;
      if (row.s3_key) {
        const store = objectStore();
        if (!store) return null;
        const object = await store.client.send(new GetObjectCommand({ Bucket: store.bucket, Key: row.s3_key }));
        bytes = new Uint8Array(await object.Body.transformToByteArray());
      } else {
        bytes = new Uint8Array(row.value_bytes || []);
      }
      if (type === "arrayBuffer") return arrayBuffer(bytes);
      if (type === "stream") return new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
      if (type === "json") return JSON.parse(new TextDecoder().decode(bytes));
      if (type === "text" || type === "text/plain") value = new TextDecoder().decode(bytes);
      else return bytes;
    }
    if (type === "json") {
      try { return JSON.parse(value); } catch { return null; }
    }
    if (type === "arrayBuffer") return arrayBuffer(new TextEncoder().encode(value));
    if (type === "stream") {
      const bytes = new TextEncoder().encode(value);
      return new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
    }
    return value;
  }

  async put(key, value, options = {}) {
    await ensureSchema();
    const name = String(key);
    const ttl = Number.isFinite(Number(options.expirationTtl)) && Number(options.expirationTtl) > 0
      ? Math.trunc(Number(options.expirationTtl)) : null;
    if (typeof value === "string") {
      await db().query(`
        INSERT INTO synora_kv(key,value_type,value_text,value_bytes,s3_key,expires_at,updated_at)
        VALUES($1,'text',$2,NULL,NULL,CASE WHEN $3::int IS NULL THEN NULL ELSE NOW()+($3::int*INTERVAL '1 second') END,NOW())
        ON CONFLICT(key) DO UPDATE SET value_type='text',value_text=EXCLUDED.value_text,value_bytes=NULL,s3_key=NULL,expires_at=EXCLUDED.expires_at,updated_at=NOW()
      `, [name, value, ttl]);
      return;
    }
    const bytes = toBytes(value);
    const store = objectStore();
    if (store) {
      const objectKey = "synora-kv/" + createHash("sha256").update(name).digest("hex");
      await store.client.send(new PutObjectCommand({
        Bucket: store.bucket, Key: objectKey, Body: Buffer.from(bytes), ContentType: "application/octet-stream"
      }));
      await db().query(`
        INSERT INTO synora_kv(key,value_type,value_text,value_bytes,s3_key,expires_at,updated_at)
        VALUES($1,'binary',NULL,NULL,$2,CASE WHEN $3::int IS NULL THEN NULL ELSE NOW()+($3::int*INTERVAL '1 second') END,NOW())
        ON CONFLICT(key) DO UPDATE SET value_type='binary',value_text=NULL,value_bytes=NULL,s3_key=EXCLUDED.s3_key,expires_at=EXCLUDED.expires_at,updated_at=NOW()
      `, [name, objectKey, ttl]);
    } else {
      await db().query(`
        INSERT INTO synora_kv(key,value_type,value_text,value_bytes,s3_key,expires_at,updated_at)
        VALUES($1,'binary',NULL,$2,NULL,CASE WHEN $3::int IS NULL THEN NULL ELSE NOW()+($3::int*INTERVAL '1 second') END,NOW())
        ON CONFLICT(key) DO UPDATE SET value_type='binary',value_text=NULL,value_bytes=EXCLUDED.value_bytes,s3_key=NULL,expires_at=EXCLUDED.expires_at,updated_at=NOW()
      `, [name, Buffer.from(bytes), ttl]);
    }
  }

  async delete(key) {
    await ensureSchema();
    const name = String(key);
    const found = await db().query("SELECT s3_key FROM synora_kv WHERE key=$1", [name]);
    await db().query("DELETE FROM synora_kv WHERE key=$1", [name]);
    const objectKey = found.rows[0]?.s3_key;
    const store = objectStore();
    if (objectKey && store) {
      try { await store.client.send(new DeleteObjectCommand({ Bucket: store.bucket, Key: objectKey })); } catch {}
    }
  }

  async list(options = {}) {
    await ensureSchema();
    const prefix = String(options.prefix || "");
    const limit = Math.max(1, Math.min(1000, Number(options.limit) || 1000));
    let offset = 0;
    if (options.cursor) {
      try { offset = Math.max(0, Number(Buffer.from(options.cursor, "base64url").toString("utf8")) || 0); } catch {}
    }
    const result = await db().query(
      "SELECT key FROM synora_kv WHERE left(key,length($1))=$1 AND (expires_at IS NULL OR expires_at>NOW()) ORDER BY key LIMIT $2 OFFSET $3",
      [prefix, limit, offset]
    );
    const count = await db().query(
      "SELECT COUNT(*)::int AS total FROM synora_kv WHERE left(key,length($1))=$1 AND (expires_at IS NULL OR expires_at>NOW())",
      [prefix]
    );
    const total = Number(count.rows[0]?.total || 0);
    const next = offset + result.rows.length;
    return {
      keys: result.rows.map(row => ({ name: row.key })),
      list_complete: next >= total,
      ...(next < total ? { cursor: Buffer.from(String(next)).toString("base64url") } : {})
    };
  }
}

class DurableStorage {
  constructor(scope) { this.scope = scope; }
  async get(key) {
    await ensureSchema();
    const result = await db().query(
      "SELECT value FROM synora_durable_state WHERE scope_key=$1 AND state_key=$2",
      [this.scope, String(key)]
    );
    return result.rows[0]?.value ?? undefined;
  }
  async put(key, value) {
    await ensureSchema();
    await db().query(
      "INSERT INTO synora_durable_state(scope_key,state_key,value,updated_at) VALUES($1,$2,$3::jsonb,NOW()) ON CONFLICT(scope_key,state_key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()",
      [this.scope, String(key), JSON.stringify(value)]
    );
  }
  async list(options = {}) {
    await ensureSchema();
    const prefix = String(options.prefix || "");
    const result = await db().query(
      "SELECT state_key,value FROM synora_durable_state WHERE scope_key=$1 AND left(state_key,length($2))=$2 ORDER BY state_key LIMIT $3",
      [this.scope, prefix, Math.max(1, Math.min(1000, Number(options.limit) || 1000))]
    );
    return new Map(result.rows.map(row => [row.state_key, row.value]));
  }
  async transaction(callback) {
    await ensureSchema();
    const client = await db().connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.scope]);
      const txn = {
        get: async key => {
          const result = await client.query("SELECT value FROM synora_durable_state WHERE scope_key=$1 AND state_key=$2", [this.scope, String(key)]);
          return result.rows[0]?.value ?? undefined;
        },
        put: async (key, value) => {
          await client.query(
            "INSERT INTO synora_durable_state(scope_key,state_key,value,updated_at) VALUES($1,$2,$3::jsonb,NOW()) ON CONFLICT(scope_key,state_key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()",
            [this.scope, String(key), JSON.stringify(value)]
          );
        }
      };
      const result = await callback(txn);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
}

class DurableNamespace {
  idFromName(name) { return String(name); }
  get(id) {
    const storage = new DurableStorage(String(id));
    const handler = new IdempotencyStore({ storage });
    return { fetch: request => handler.fetch(request) };
  }
}

class PostgresRateLimiter {
  async limit({ key, delta = 1 }) {
    await ensureSchema();
    const max = Math.max(10, Math.min(10000, Number(process.env.SYNORA_RATE_LIMIT_MAX) || 100));
    const increment = Math.max(1, Math.min(100, Number(delta) || 1));
    const result = await db().query(`
      INSERT INTO synora_rate_limits(rate_key,window_started_at,request_count)
      VALUES($1,NOW(),$2)
      ON CONFLICT(rate_key) DO UPDATE SET
        request_count=CASE WHEN synora_rate_limits.window_started_at <= NOW()-INTERVAL '1 minute' THEN EXCLUDED.request_count ELSE synora_rate_limits.request_count+EXCLUDED.request_count END,
        window_started_at=CASE WHEN synora_rate_limits.window_started_at <= NOW()-INTERVAL '1 minute' THEN NOW() ELSE synora_rate_limits.window_started_at END
      RETURNING request_count
    `, [String(key), increment]);
    return { success: Number(result.rows[0]?.request_count || 0) <= max };
  }
}

class CloudflareAIRestAdapter {
  async run(model, input) {
    const accountId = process.env.CF_ACCOUNT_ID;
    const token = process.env.CF_API_TOKEN;
    if (!accountId || !token) {
      const error = new Error("برای حفظ قابلیت تصویر، CF_ACCOUNT_ID و CF_API_TOKEN باید در میزبان مستقل تنظیم شوند؛ این مقادیر در کد ذخیره نمی‌شوند.");
      error.status = 503;
      throw error;
    }
    const url = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/ai/run/" + String(model).split("/").map(encodeURIComponent).join("/");
    const headers = { Authorization: "Bearer " + token };
    let body;
    if (input?.multipart?.body) {
      const formBytes = await new Response(input.multipart.body).arrayBuffer();
      headers["content-type"] = input.multipart.contentType || "application/octet-stream";
      body = formBytes;
    } else {
      headers["content-type"] = "application/json";
      body = JSON.stringify(input || {});
    }
    const response = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(120000) });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      const error = new Error("Workers AI REST returned HTTP " + response.status + (detail ? ": " + detail.slice(0, 180) : ""));
      error.status = response.status === 429 ? 429 : 502;
      throw error;
    }
    if (contentType.includes("application/json")) {
      const payload = await response.json();
      const result = payload?.result || payload;
      if (typeof result?.image === "string") return { image: result.image };
      if (typeof result?.data === "string") return { image: result.data };
      throw new Error("Workers AI REST returned no image data.");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let offset=0; offset<bytes.length; offset+=0x8000) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset+0x8000)));
    return { image: btoa(binary) };
  }
}

export function createIndependentBindings() {
  const configured = Boolean(process.env.DATABASE_URL);
  return {
    SYNORA_RUNTIME: "nodejs-independent",
    SYNORA_API_TOKEN: process.env.SYNORA_API_TOKEN || "",
    MANUS_API_KEY: process.env.MANUS_API_KEY || "",
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
    GEMINI_MODEL: process.env.GEMINI_MODEL || "",
    GEMINI_FALLBACK_MODELS: process.env.GEMINI_FALLBACK_MODELS || "",
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || "",
    OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || "",
    GITHUB_ACTIONS_TOKEN: process.env.GITHUB_ACTIONS_TOKEN || "",
    BRIDGE_API_SECRET: process.env.BRIDGE_API_SECRET || "",
    AGNES_API_KEY: process.env.AGNES_API_KEY || "",
    CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID || "",
    CF_API_TOKEN: process.env.CF_API_TOKEN || "",
    SYNORA_HISTORY: configured ? new PostgresKV() : null,
    SYNORA_IDEMPOTENCY: configured ? new DurableNamespace() : null,
    SYNORA_RATE_LIMITER: configured ? new PostgresRateLimiter() : null,
    AI: new CloudflareAIRestAdapter()
  };
}

export async function checkIndependentStorage() {
  await ensureSchema();
  await db().query("SELECT 1");
  return { database: true, object_storage: Boolean(objectStore()) };
}

const JOB_KEY_PREFIX = "job:";
const IDEMPOTENCY_KEY_PREFIX = "idem:";
const EVENT_KEY_PREFIX = "event:";

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function requireId(value, code) {
  const id = String(value ?? "").trim();
  if (!id || id.length > 200) throw new TypeError(code);
  return id;
}

function allowedTransition(from, to) {
  return (from === "queued" && to === "running")
    || (from === "running" && ["waiting_agent", "succeeded", "failed"].includes(to))
    || (from === "waiting_agent" && ["succeeded", "failed"].includes(to))
    || from === to;
}

/**
 * Cloudflare Durable Object implementation of the SYNORA job-store contract.
 * Bind this class to a dedicated Preview-only namespace before use.
 * One object is selected per authenticated owner by the client adapter.
 */
export class HubJobStoreDurableObject {
  constructor(ctx) {
    this.ctx = ctx;
    this.storage = ctx.storage;
  }

  async createOrGet(job) {
    if (!job || typeof job !== "object" || Array.isArray(job)) throw new TypeError("HUB_JOB_INVALID");
    const id = requireId(job.id, "HUB_JOB_ID_REQUIRED");
    const idempotencyKey = job.request?.idempotencyKey
      ? requireId(job.request.idempotencyKey, "HUB_IDEMPOTENCY_KEY_INVALID")
      : null;

    return this.storage.transaction(async txn => {
      if (idempotencyKey) {
        const existingId = await txn.get(IDEMPOTENCY_KEY_PREFIX + encodeURIComponent(idempotencyKey));
        if (existingId) {
          const existing = await txn.get(JOB_KEY_PREFIX + existingId);
          if (existing) return { job: clone(existing), duplicate: true };
        }
      }
      const key = JOB_KEY_PREFIX + id;
      if (await txn.get(key)) throw new Error("HUB_JOB_ID_CONFLICT");
      const record = clone(job);
      await txn.put(key, record);
      if (idempotencyKey) {
        await txn.put(IDEMPOTENCY_KEY_PREFIX + encodeURIComponent(idempotencyKey), id);
      }
      return { job: clone(record), duplicate: false };
    });
  }

  async get(jobId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    return clone(await this.storage.get(JOB_KEY_PREFIX + id) || null);
  }

  async listWaiting({ limit = 25 } = {}) {
    const safeLimit = Math.max(1, Math.min(100, Number.isInteger(Number(limit)) ? Number(limit) : 25));
    const records = await this.storage.list({ prefix: JOB_KEY_PREFIX, limit: 1000 });
    return [...records.values()]
      .filter(job => job && job.status === "waiting_agent")
      .sort((a, b) => Number(a.updatedAt || a.createdAt || 0) - Number(b.updatedAt || b.createdAt || 0))
      .slice(0, safeLimit)
      .map(clone);
  }

  async claimDelivery(jobId, eventId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    const event = requireId(eventId, "HUB_DELIVERY_EVENT_ID_REQUIRED");
    return this.storage.transaction(async txn => {
      const key = JOB_KEY_PREFIX + id;
      const current = await txn.get(key);
      if (!current) throw new Error("HUB_JOB_NOT_FOUND");
      if (current.status !== "succeeded") return { acquired: false, reason: "job_not_succeeded" };
      if (current.delivery?.status) return { acquired: false, reason: "delivery_already_claimed" };
      const next = { ...current, delivery: { status: "sending", eventId: event, startedAt: Date.now() } };
      await txn.put(key, next);
      return { acquired: true, job: clone(next) };
    });
  }

  async finishDelivery(jobId, eventId, result) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    const event = requireId(eventId, "HUB_DELIVERY_EVENT_ID_REQUIRED");
    if (!result || !["delivered", "review"].includes(result.status)) throw new TypeError("HUB_DELIVERY_RESULT_INVALID");
    return this.storage.transaction(async txn => {
      const key = JOB_KEY_PREFIX + id;
      const current = await txn.get(key);
      if (!current) throw new Error("HUB_JOB_NOT_FOUND");
      if (current.delivery?.eventId !== event || current.delivery?.status !== "sending") {
        throw new Error("HUB_DELIVERY_CLAIM_MISMATCH");
      }
      const delivery = {
        ...current.delivery,
        status: result.status,
        updatedAt: Number(result.updatedAt || Date.now()),
        error: result.error ? String(result.error).slice(0, 120) : null,
        deliveredFiles: Array.isArray(result.deliveredFiles) ? result.deliveredFiles.slice(0, 30).map(String) : []
      };
      const next = { ...current, delivery };
      await txn.put(key, next);
      return clone(next);
    });
  }

  async update(jobId, patch) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TypeError("HUB_JOB_PATCH_INVALID");
    const allowed = new Set(["status", "updatedAt", "externalTaskId", "output", "error"]);
    if (Object.keys(patch).some(key => !allowed.has(key))) throw new TypeError("HUB_JOB_PATCH_FIELD_FORBIDDEN");

    return this.storage.transaction(async txn => {
      const key = JOB_KEY_PREFIX + id;
      const current = await txn.get(key);
      if (!current) throw new Error("HUB_JOB_NOT_FOUND");
      if (patch.status && !allowedTransition(current.status, patch.status)) {
        throw new Error("HUB_JOB_STATE_TRANSITION_INVALID");
      }
      const next = { ...current, ...clone(patch) };
      await txn.put(key, next);
      return clone(next);
    });
  }

  async claimRun(jobId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    return this.storage.transaction(async txn => {
      const key = JOB_KEY_PREFIX + id;
      const current = await txn.get(key);
      if (!current || current.status !== "queued") return false;
      await txn.put(key, { ...current, status: "running" });
      return true;
    });
  }

  async completeOnce(jobId, eventId, patch) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    const event = requireId(eventId, "HUB_EVENT_ID_REQUIRED");
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TypeError("HUB_JOB_PATCH_INVALID");
    const allowed = new Set(["status", "updatedAt", "externalTaskId", "output", "error"]);
    if (Object.keys(patch).some(key => !allowed.has(key))) throw new TypeError("HUB_JOB_PATCH_FIELD_FORBIDDEN");

    return this.storage.transaction(async txn => {
      const jobKey = JOB_KEY_PREFIX + id;
      const current = await txn.get(jobKey);
      if (!current) throw new Error("HUB_JOB_NOT_FOUND");
      const completionKey = "completion:" + id;
      if (await txn.get(completionKey)) return { job: clone(current), duplicate: true };
      if (current.status !== "waiting_agent") throw new Error("HUB_JOB_NOT_WAITING_FOR_AGENT");
      if (!["succeeded", "failed"].includes(patch.status)
        || !allowedTransition(current.status, patch.status)) {
        throw new Error("HUB_JOB_STATE_TRANSITION_INVALID");
      }
      const next = { ...current, ...clone(patch) };
      await txn.put(jobKey, next);
      await txn.put(completionKey, event);
      await txn.put(EVENT_KEY_PREFIX + id + ":" + encodeURIComponent(event), true);
      return { job: clone(next), duplicate: false };
    });
  }
}

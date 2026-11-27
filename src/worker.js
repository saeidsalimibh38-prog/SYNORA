const TASK_ID = /^[A-Za-z0-9]{22}$/;
const MAX_BODY_BYTES = 1024 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

function authorized(request, expected) {
  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!expected || !match) return false;
  const actual = match[1];
  if (actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return mismatch === 0;
}

async function readJson(request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) return { error: "Request body exceeds 1 MB.", status: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return { error: "Request body exceeds 1 MB.", status: 413 };
  }
  try {
    return { value: raw ? JSON.parse(raw) : {} };
  } catch {
    return { error: "Request body must be valid JSON.", status: 400 };
  }
}

async function manusRequest(env, path, options = {}) {
  if (!env.MANUS_API_KEY) {
    const error = new Error("Manus is not configured on this Worker.");
    error.status = 503;
    throw error;
  }

  const response = await fetch(`https://api.manus.ai${path}`, {
    ...options,
    headers: {
      "x-manus-api-key": env.MANUS_API_KEY,
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers
    },
    signal: AbortSignal.timeout(30000)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    const message = data?.error?.message || `Manus API returned HTTP ${response.status}.`;
    const error = new Error(message);
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  return data;
}

async function handle(request, env) {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/health") {
    return json({ ok: true, service: "SYNORA", runtime: "cloudflare-workers", version: "0.2.0" });
  }

  if (!env.SYNORA_API_TOKEN) {
    return json({ ok: false, error: "SYNORA authentication is not configured." }, 503);
  }
  if (!authorized(request, env.SYNORA_API_TOKEN)) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  if (request.method === "POST" && url.pathname === "/api/tasks") {
    const parsed = await readJson(request);
    if (parsed.error) return json({ ok: false, error: parsed.error }, parsed.status);
    const input = parsed.value;
    if (typeof input.message !== "string" || !input.message.trim()) {
      return json({ ok: false, error: "A non-empty message is required." }, 400);
    }
    if (input.message.length > 30000) {
      return json({ ok: false, error: "Message is too long." }, 400);
    }

    const result = await manusRequest(env, "/v2/task.create", {
      method: "POST",
      body: JSON.stringify({
        message: { content: input.message.trim() },
        ...(typeof input.title === "string" && input.title.trim()
          ? { title: input.title.trim().slice(0, 200) } : {}),
        ...(typeof input.project_id === "string" && input.project_id.trim()
          ? { project_id: input.project_id.trim() } : {}),
        share_visibility: "private"
      })
    });

    return json({
      ok: true,
      provider: "manus",
      task_id: result.task_id,
      task_title: result.task_title,
      task_url: result.task_url
    }, 201);
  }

  const match = url.pathname.match(/^\/api\/tasks\/([^/]+)\/messages$/);
  if (match) {
    const taskId = match[1];
    if (!TASK_ID.test(taskId)) {
      return json({ ok: false, error: "Invalid task ID." }, 400);
    }

    if (request.method === "GET") {
      const rawLimit = Number(url.searchParams.get("limit") || 50);
      const limit = Math.min(200, Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 50));
      const query = new URLSearchParams({
        task_id: taskId,
        order: url.searchParams.get("order") === "asc" ? "asc" : "desc",
        limit: String(limit)
      });
      const cursor = url.searchParams.get("cursor");
      if (cursor) query.set("cursor", cursor);
      const result = await manusRequest(env, `/v2/task.listMessages?${query}`);
      return json(result);
    }

    if (request.method === "POST") {
      const parsed = await readJson(request);
      if (parsed.error) return json({ ok: false, error: parsed.error }, parsed.status);
      const input = parsed.value;
      if (typeof input.message !== "string" || !input.message.trim()) {
        return json({ ok: false, error: "A non-empty message is required." }, 400);
      }
      if (input.message.length > 30000) {
        return json({ ok: false, error: "Message is too long." }, 400);
      }
      const result = await manusRequest(env, "/v2/task.sendMessage", {
        method: "POST",
        body: JSON.stringify({
          task_id: taskId,
          message: { content: input.message.trim() }
        })
      });
      return json({
        ok: true,
        provider: "manus",
        task_id: result.task_id,
        status: result.status
      });
    }
  }

  return json({ ok: false, error: "Route not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 502;
      return json({ ok: false, error: error.message || "Unexpected error." }, status);
    }
  }
};

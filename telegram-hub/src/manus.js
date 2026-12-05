const BASE_URL = "https://api.manus.ai";

function apiKey(env) {
  const value = env?.MANUS_API_KEY;
  if (typeof value !== "string" || !value.trim()) {
    const error = new Error("manus_not_configured");
    error.code = "MANUS_NOT_CONFIGURED";
    throw error;
  }
  return value.trim();
}

async function manusRequest(env, path, options = {}) {
  const key = apiKey(env);
  let response;
  try {
    response = await fetch(BASE_URL + path, {
      ...options,
      headers: {
        "x-manus-api-key": key,
        ...(options.body ? { "content-type": "application/json" } : {}),
        ...options.headers
      },
      signal: AbortSignal.timeout(25000)
    });
  } catch (cause) {
    const error = new Error(String(cause?.message || "manus_network_error").slice(0, 240));
    error.code = cause?.name === "TimeoutError" || cause?.name === "AbortError" ? "MANUS_REQUEST_TIMEOUT" : "MANUS_NETWORK_ERROR";
    error.stage = String(path).slice(0, 120);
    throw error;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) {
    const error = new Error(String(data?.error?.message || data?.message || "manus_http_" + response.status).slice(0, 240));
    error.code = response.status >= 500 ? "MANUS_TEMPORARY_ERROR" : "MANUS_REQUEST_REJECTED";
    error.status = response.status;
    error.stage = String(path).slice(0, 120);
    error.upstreamCode = String(data?.error?.code || data?.code || data?.error_code || "").slice(0, 100) || null;
    error.requestId = String(response.headers.get("x-request-id") || response.headers.get("request-id") || response.headers.get("x-correlation-id") || "").slice(0, 120) || null;
    throw error;
  }
  return data;
}

export async function getManusTasks(env, { limit = 20, cursor, order = "desc", status = "stopped", sort = "last_activity" } = {}) {
  const query = new URLSearchParams({
    limit: String(Math.min(100, Math.max(1, Number(limit) || 20))),
    order,
    sort
  });
  if (cursor) query.set("cursor", String(cursor));
  if (status) {
    for (const value of (Array.isArray(status) ? status : [status])) {
      query.append("status", String(value));
    }
  }
  return manusRequest(env, "/v2/task.list?" + query.toString());
}

export async function createManusTask(env, { text, title, fileId = null } = {}) {
  const message = String(text || "").trim();
  if (!message) throw new TypeError("A non-empty Manus task message is required.");
  if (message.length > 20000) throw new RangeError("Manus task message is too long.");

  return manusRequest(env, "/v2/task.create", {
    method: "POST",
    body: JSON.stringify({
      message: { content: fileId ? [{ type: "text", text: message }, { type: "file", file_id: String(fileId) }] : message },
      ...(title ? { title: String(title).slice(0, 120) } : {}),
      share_visibility: "private"
    })
  });
}

export async function getManusTaskMessages(env, taskId, { order = "desc", limit = 50, cursor, verbose = false, startEventId } = {}) {
  if (!taskId || typeof taskId !== "string") throw new TypeError("A Manus task ID is required.");
  const query = new URLSearchParams({
    task_id: taskId,
    order,
    limit: String(Math.min(100, Math.max(1, Number(limit) || 50)))
  });
  if (cursor) query.set("cursor", String(cursor));
  if (verbose) query.set("verbose", "true");
  if (startEventId) query.set("start_event_id", String(startEventId));
  return manusRequest(env, "/v2/task.listMessages?" + query.toString());
}

export async function getManusTaskDetail(env, taskId) {
  if (!taskId || typeof taskId !== "string") throw new TypeError("A Manus task ID is required.");
  const query = new URLSearchParams({ task_id: taskId });
  return manusRequest(env, "/v2/task.detail?" + query.toString());
}

export async function sendManusTaskMessage(env, taskId, text, fileId = null) {
  const message = String(text || "").trim();
  if (!taskId || typeof taskId !== "string" || !message) throw new TypeError("A task ID and non-empty follow-up message are required.");
  return manusRequest(env, "/v2/task.sendMessage", {
    method: "POST",
    body: JSON.stringify({ task_id: taskId, message: { content: fileId ? [{ type: "text", text: message }, { type: "file", file_id: String(fileId) }] : message } })
  });
}

const BASE_URL = (process.env.MANUS_API_BASE_URL || "https://api.manus.ai").replace(/\/$/, "");

function apiKey() {
  const value = process.env.MANUS_API_KEY;
  if (!value) {
    const error = new Error("Manus is not configured on this server.");
    error.status = 503;
    throw error;
  }
  return value;
}

async function request(path, options = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      "x-manus-api-key": apiKey(),
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers
    },
    signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    const error = new Error(data?.error?.message || `Manus API error (${response.status})`);
    error.status = response.status >= 500 ? 502 : response.status;
    throw error;
  }
  return data;
}

export function createTask({ message, title, projectId }) {
  return request("/v2/task.create", {
    method: "POST",
    body: JSON.stringify({
      message: { content: message },
      ...(title ? { title } : {}),
      ...(projectId ? { project_id: projectId } : {}),
      share_visibility: "private"
    })
  });
}

export function getTaskMessages(taskId, { order = "desc", limit = 50, cursor } = {}) {
  const query = new URLSearchParams({
    task_id: taskId,
    order,
    limit: String(Math.min(200, Math.max(1, Number(limit) || 50)))
  });
  if (cursor) query.set("cursor", cursor);
  return request(`/v2/task.listMessages?${query}`);
}

export function sendTaskMessage(taskId, message) {
  return request("/v2/task.sendMessage", {
    method: "POST",
    body: JSON.stringify({ task_id: taskId, message: { content: message } })
  });
}

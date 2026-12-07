import {
  createManusTask,
  sendManusTaskMessage,
  getManusTaskDetail,
  getManusTaskMessages
} from "../manus.js";

const CAPABILITIES = Object.freeze([
  "project.build",
  "code.execute",
  "files.create",
  "media.generate",
  "task.track",
  "task.create",
  "task.continue",
  "task.messages",
  "task.result"
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function taskRecord(value) {
  if (!value || typeof value !== "object") return {};
  return value.task && typeof value.task === "object" ? value.task
    : value.data?.task && typeof value.data.task === "object" ? value.data.task
    : value.data && typeof value.data === "object" ? value.data
    : value;
}

function taskIdFrom(value) {
  const task = taskRecord(value);
  const id = task.task_id ?? task.taskId ?? task.id ?? value?.task_id ?? value?.taskId ?? value?.id;
  return String(id ?? "").trim();
}

function normalizedStatus(value) {
  const task = taskRecord(value);
  const status = String(task.status || task.state || "").toLowerCase();
  if (["completed", "succeeded", "success", "done"].includes(status)) return "completed";
  if (["failed", "error"].includes(status)) return "failed";
  if (["stopped", "cancelled", "canceled"].includes(status)) return "stopped";
  if (["running", "processing", "pending", "queued", "created"].includes(status)) return "pending";
  return "unknown";
}

function textFromMessages(value) {
  const root = value && typeof value === "object" ? value : {};
  const messages = Array.isArray(root.messages) ? root.messages
    : Array.isArray(root.data?.messages) ? root.data.messages
    : Array.isArray(root.data) ? root.data
    : [];
  return messages.map(message => {
    const content = message?.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content
      .filter(part => part?.type === "text" || typeof part?.text === "string")
      .map(part => String(part.text || "")).join("\n");
    return String(message?.text || "");
  }).filter(Boolean).join("\n\n").trim();
}

function artifactsFrom(value) {
  const task = taskRecord(value);
  const source = task.artifacts || task.output?.artifacts || task.files || [];
  if (!Array.isArray(source)) return [];
  return source.slice(0, 30).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const name = String(item.name || item.filename || item.file_name || "").trim();
    if (!name) return [];
    return [{
      name,
      mimeType: String(item.mime_type || item.mimeType || item.content_type || "application/octet-stream"),
      size: Number.isFinite(Number(item.size_bytes ?? item.size)) ? Number(item.size_bytes ?? item.size) : null,
      uri: item.url || item.download_url || item.uri || null,
      sha256: item.sha256 || null
    }];
  });
}

/**
 * Manus implementation of the transport-neutral Hub agent contract.
 * All upstream operations are injectable so tests never create real Manus tasks.
 */
export function createManusAgent({ env = null, createTask, sendMessage, getDetail, getMessages } = {}) {
  const operations = {
    createTask: createTask || (input => createManusTask(env, input)),
    sendMessage: sendMessage || ((id, text, fileId) => sendManusTaskMessage(env, id, text, fileId)),
    getDetail: getDetail || (id => getManusTaskDetail(env, id)),
    getMessages: getMessages || ((id, options) => getManusTaskMessages(env, id, options))
  };
  for (const [name, fn] of Object.entries(operations)) {
    if (typeof fn !== "function") throw new TypeError("MANUS_ADAPTER_DEPENDENCY_INVALID_" + name.toUpperCase());
  }

  return Object.freeze({
    id: "manus",
    capabilities: CAPABILITIES,

    async start({ request, plan } = {}) {
      const text = String(request?.text || "").trim();
      if (!text) throw fail("MANUS_ADAPTER_REQUEST_TEXT_REQUIRED");

      const created = await operations.createTask({
        text,
        title: plan?.title || plan?.projectName || undefined
      });
      const externalTaskId = taskIdFrom(created);
      if (!externalTaskId) throw fail("MANUS_ADAPTER_TASK_ID_MISSING");

      return { status: "pending", externalTaskId };
    },

    async continueTask({ externalTaskId, text, fileId = null } = {}) {
      const id = String(externalTaskId || "").trim();
      const message = String(text || "").trim();
      if (!id) throw fail("MANUS_ADAPTER_TASK_ID_REQUIRED");
      if (!message) throw fail("MANUS_ADAPTER_MESSAGE_REQUIRED");

      await operations.sendMessage(id, message, fileId);
      return { status: "pending", externalTaskId: id };
    },

    async inspect(externalTaskId) {
      const id = String(externalTaskId || "").trim();
      if (!id) throw fail("MANUS_ADAPTER_TASK_ID_REQUIRED");

      const [detail, messages] = await Promise.all([
        operations.getDetail(id),
        operations.getMessages(id, { order: "desc", limit: 50 })
      ]);
      const task = taskRecord(detail);
      const status = normalizedStatus(detail);
      const messageText = textFromMessages(messages);
      const outputText = String(task.output?.text || task.result?.text || task.output_text || "").trim();
      const text = outputText || messageText;

      if (status === "completed") {
        return {
          status: "completed",
          output: {
            text,
            summary: String(task.summary || "").slice(0, 2000),
            artifacts: artifactsFrom(detail)
          }
        };
      }
      if (status === "failed" || status === "stopped") {
        return {
          status: "failed",
          error: { code: status === "failed" ? "MANUS_TASK_FAILED" : "MANUS_TASK_STOPPED" }
        };
      }
      return { status: "pending", externalTaskId: id, upstreamStatus: status };
    }
  });
}

export const MANUS_AGENT_CAPABILITIES = CAPABILITIES;

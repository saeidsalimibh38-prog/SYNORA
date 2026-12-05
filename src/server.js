import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { createTask, getTaskMessages, sendTaskMessage } from "./providers/manus.js";
import { handleTelegramUpdate, replyToTelegramInbox } from "./telegram.js";

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const TASK_ID = /^[A-Za-z0-9]{22}$/;

function json(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(body));
}

function authorized(req) {
  const expected = process.env.SYNORA_API_TOKEN || "";
  const actual = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!expected || !actual) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function bodyJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (Buffer.byteLength(raw) > 1024 * 1024) {
      const error = new Error("Request body exceeds 1 MB.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, { ok: true, service: "SYNORA", version: "0.1.0" });
  }

  if (req.method === "POST" && url.pathname === "/telegram/webhook") {
    const expected = process.env.TELEGRAM_WEBHOOK_SECRET || "";
    const actual = req.headers["x-telegram-bot-api-secret-token"] || "";
    const a = Buffer.from(actual);
    const b = Buffer.from(expected);
    if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
      return json(res, 401, { ok: false, error: "Invalid Telegram webhook secret." });
    }
    try {
      const update = await bodyJson(req);
      await handleTelegramUpdate(update);
      return json(res, 200, { ok: true });
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 502;
      return json(res, status, { ok: false, error: error.message || "Telegram update failed." });
    }
  }

  if (!authorized(req)) return json(res, 401, { ok: false, error: "Unauthorized" });

  try {
    if (req.method === "POST" && url.pathname === "/api/telegram/reply") {
      const input = await bodyJson(req);
      const result = await replyToTelegramInbox({
        issueNumber: Number(input.issue_number),
        message: input.message
      });
      return json(res, 200, result);
    }

    if (req.method === "POST" && url.pathname === "/api/tasks") {
      const input = await bodyJson(req);
      if (typeof input.message !== "string" || !input.message.trim()) {
        return json(res, 400, { ok: false, error: "A non-empty message is required." });
      }
      const result = await createTask({
        message: input.message.trim(),
        title: typeof input.title === "string" ? input.title.trim().slice(0, 200) : undefined,
        projectId: typeof input.project_id === "string" ? input.project_id : undefined
      });
      return json(res, 201, {
        ok: true,
        provider: "manus",
        task_id: result.task_id,
        task_title: result.task_title,
        task_url: result.task_url
      });
    }

    const match = url.pathname.match(/^\/api\/tasks\/([^/]+)\/messages$/);
    if (match && !TASK_ID.test(match[1])) {
      return json(res, 400, { ok: false, error: "Invalid task ID." });
    }

    if (match && req.method === "GET") {
      const result = await getTaskMessages(match[1], {
        order: url.searchParams.get("order") === "asc" ? "asc" : "desc",
        limit: url.searchParams.get("limit") || 50,
        cursor: url.searchParams.get("cursor") || undefined
      });
      return json(res, 200, result);
    }

    if (match && req.method === "POST") {
      const input = await bodyJson(req);
      if (typeof input.message !== "string" || !input.message.trim()) {
        return json(res, 400, { ok: false, error: "A non-empty message is required." });
      }
      const result = await sendTaskMessage(match[1], input.message.trim());
      return json(res, 200, {
        ok: true,
        provider: "manus",
        task_id: result.task_id,
        status: result.status
      });
    }

    return json(res, 404, { ok: false, error: "Route not found." });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 502;
    return json(res, status, { ok: false, error: error.message || "Unexpected error." });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SYNORA listening on ${HOST}:${PORT}`);
});

import { createServer } from "node:http";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { WEB_APP } from "./worker.js";
import { createTask, getTaskMessages, sendTaskMessage } from "./providers/manus.js";
import { providerStatus, createPortableTask, continuePortableTask, listPortableMessages } from "./providers/portable.js";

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

function serveApp(res) {
  const nonce = randomBytes(16).toString("base64");
  const html = WEB_APP.replace(/<script\b(?![^>]*\bnonce=)/gi, `<script nonce="${nonce}"`);
  const csp = `default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob: data: https://manuscdn.com https://*.manuscdn.com; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'`;
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": csp
  });
  res.end(html);
}

export async function handleRequest(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/") return serveApp(res);

  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, { ok: true, service: "SYNORA", runtime: "nodejs", version: "0.2.0" });
  }

  if (!authorized(req)) return json(res, 401, { ok: false, error: "Unauthorized" });

  try {
    if (req.method === "GET" && url.pathname === "/api/verify") {
      return json(res, 200, { ok: true, service: "SYNORA", authenticated: true, runtime: "nodejs" });
    }

    if (req.method === "GET" && url.pathname === "/api/providers") {
      return json(res, 200, {
        ok: true,
        default_provider: "manus",
        providers: providerStatus().map(provider => {
          const configured = provider.configured && (provider.id === "manus" || Boolean(process.env.DATABASE_URL));
          return { ...provider, configured, available: configured };
        }),
        storage: { configured: Boolean(process.env.DATABASE_URL) }
      });
    }

    if (req.method === "GET" && url.pathname === "/api/openrouter/models") {
      if (!process.env.OPENROUTER_API_KEY) return json(res, 503, { ok: false, error: "OpenRouter is not configured." });
      try {
        const response = await fetch("https://openrouter.ai/api/v1/models", {
          headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "X-Title": "SYNORA" },
          signal: AbortSignal.timeout(20000)
        });
        if (!response.ok) return json(res, 502, { ok: false, error: `OpenRouter model catalog returned HTTP ${response.status}.` });
        const payload = await response.json();
        const models = (Array.isArray(payload.data) ? payload.data : [])
          .filter(item => item && typeof item.id === "string" && item.id.endsWith(":free") &&
            item.pricing && Number(item.pricing.prompt) === 0 && Number(item.pricing.completion) === 0)
          .map(item => ({ id: item.id, name: typeof item.name === "string" ? item.name : item.id,
            context_length: Number.isFinite(Number(item.context_length)) ? Number(item.context_length) : null }))
          .sort((a,b) => a.name.localeCompare(b.name)).slice(0,150);
        return json(res, 200, { ok: true, models, count: models.length, source: "openrouter_free_catalog" });
      } catch {
        return json(res, 502, { ok: false, error: "Could not retrieve OpenRouter free models." });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/tasks/continue") {
      const input = await bodyJson(req);
      if (typeof input.task_id !== "string" || !/^[A-Za-z0-9]{22}$/.test(input.task_id)) {
        return json(res, 400, { ok: false, error: "Invalid task ID." });
      }
      if (typeof input.message !== "string" || !input.message.trim()) {
        return json(res, 400, { ok: false, error: "A non-empty message is required." });
      }
      if (input.message.length > 30000) return json(res, 400, { ok: false, error: "Message is too long." });
      if (input.task_id.startsWith("G") || input.task_id.startsWith("O")) {
        const result = await continuePortableTask(input.task_id, input.message.trim());
        return json(res, 200, { ok: true, provider: input.task_id.startsWith("G") ? "gemini" : "openrouter", ...result });
      }
      const result = await sendTaskMessage(input.task_id, input.message.trim());
      return json(res, 200, { ok: true, provider: "manus", task_id: result.task_id, status: result.status });
    }

    const resultMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/result$/);
    if (req.method === "GET" && resultMatch && /^[A-Za-z0-9]{22}$/.test(resultMatch[1])) {
      const taskId = resultMatch[1];
      const result = taskId.startsWith("G") || taskId.startsWith("O")
        ? await listPortableMessages(taskId)
        : await getTaskMessages(taskId, { order: "desc", limit: 50 });
      const messages = Array.isArray(result.messages) ? result.messages : [];
      const final = messages.find(item => item?.assistant_message?.delivery_kind === "final" || item?.assistant_message?.content?.text);
      const answer = typeof final?.assistant_message?.content?.text === "string" ? final.assistant_message.content.text : null;
      return json(res, 200, { ok: true, answer, cached: Boolean(answer), messages_checked: messages.length });
    }

    const messageMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/messages$/);
    if (req.method === "GET" && messageMatch && /^[A-Za-z0-9]{22}$/.test(messageMatch[1])) {
      const taskId = messageMatch[1];
      const result = taskId.startsWith("G") || taskId.startsWith("O")
        ? await listPortableMessages(taskId)
        : await getTaskMessages(taskId, {
            order: url.searchParams.get("order") === "asc" ? "asc" : "desc",
            limit: url.searchParams.get("limit") || 50,
            cursor: url.searchParams.get("cursor") || undefined
          });
      return json(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/tasks") {
      const input = await bodyJson(req);
      if (typeof input.message !== "string" || !input.message.trim()) {
        return json(res, 400, { ok: false, error: "A non-empty message is required." });
      }
      if (input.message.length > 30000) return json(res, 400, { ok: false, error: "Message is too long." });
      const providerId = typeof input.provider_id === "string" ? input.provider_id : "manus";
      if (input.attachments && (!Array.isArray(input.attachments) || input.attachments.length)) {
        return json(res, 415, { ok: false, error: "File attachments are not yet enabled on the independent runtime." });
      }
      if (providerId === "gemini" || providerId === "openrouter") {
        const result = await createPortableTask(providerId, {
          message: input.message.trim(),
          title: typeof input.title === "string" ? input.title.trim().slice(0, 200) : undefined,
          modelId: typeof input.model_id === "string" ? input.model_id : null
        });
        return json(res, 201, { ok: true, provider: providerId, task_id: result.task_id, task_title: result.task_title, model: result.model });
      }
      if (providerId !== "manus") return json(res, 400, { ok: false, error: "The selected AI provider is not available." });
      const result = await createTask({
        message: input.message.trim(),
        title: typeof input.title === "string" ? input.title.trim().slice(0, 200) : undefined,
        projectId: typeof input.project_id === "string" ? input.project_id : undefined
      });
      return json(res, 201, { ok: true, provider: "manus", task_id: result.task_id, task_title: result.task_title, task_url: result.task_url });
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
      if (input.message.length > 30000) return json(res, 400, { ok: false, error: "Message is too long." });
      if (match[1].startsWith("G") || match[1].startsWith("O")) {
        const result = await continuePortableTask(match[1], input.message.trim());
        return json(res, 200, {
          ok: true,
          provider: match[1].startsWith("G") ? "gemini" : "openrouter",
          task_id: result.task_id,
          status: result.status
        });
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
}

if (!process.env.VERCEL) {
  const server = createServer(handleRequest);
  server.listen(PORT, HOST, () => {
    console.log(`SYNORA listening on ${HOST}:${PORT}`);
  });
}

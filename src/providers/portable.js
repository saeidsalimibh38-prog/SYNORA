import { randomUUID } from "node:crypto";
import pg from "pg";

const { Pool } = pg;
let pool;
let schemaReady;

function database() {
  if (!process.env.DATABASE_URL) {
    const error = new Error("Independent provider storage is not configured. Set DATABASE_URL.");
    error.status = 503;
    throw error;
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
  }
  return pool;
}

async function ensureSchema() {
  if (!schemaReady) {
    schemaReady = database().query(`
      CREATE TABLE IF NOT EXISTS synora_provider_tasks (
        task_id VARCHAR(22) PRIMARY KEY,
        provider_id VARCHAR(20) NOT NULL,
        model_id VARCHAR(180),
        interaction_id TEXT,
        messages JSONB NOT NULL DEFAULT '[]'::jsonb,
        answer TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(error => { schemaReady = null; throw error; });
  }
  await schemaReady;
}

function fail(message, status = 502, code = "PROVIDER_ERROR") {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function newTaskId() {
  return randomUUID().replace(/-/g, "").slice(0, 22);
}

function safeModel(value, pattern) {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

async function callGemini(message, previousInteractionId = null, preferredModel = null) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw fail("Google Gemini is not configured.", 503, "GEMINI_NOT_CONFIGURED");
  const modelPattern = /^[A-Za-z0-9._-]{2,80}$/;
  const primary = safeModel(preferredModel, modelPattern) || safeModel(process.env.GEMINI_MODEL, modelPattern) || "gemini-3.8-flash";
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS || "gemini-3.5-flash-lite")
    .split(/[;,]/).map(x => safeModel(x.trim(), modelPattern)).filter(Boolean).filter(x => x !== primary).slice(0, 2);
  const candidates = previousInteractionId ? [primary] : [primary, ...fallbacks];
  let lastStatus = 502;
  for (const model of candidates) {
    let response;
    try {
      response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: { "x-goog-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ model, input: message, ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}) }),
        signal: AbortSignal.timeout(60000)
      });
    } catch (error) {
      throw fail(error?.name === "TimeoutError" ? "Google Gemini request timed out." : "Could not connect to Google Gemini.", 502, "GEMINI_NETWORK_ERROR");
    }
    const data = await response.json().catch(() => ({}));
    if (response.status === 503 && !previousInteractionId && model !== candidates[candidates.length - 1]) {
      lastStatus = 503;
      continue;
    }
    if (!response.ok) throw fail(response.status === 429 ? "Google Gemini rate limit reached." : `Google Gemini returned HTTP ${response.status}.`, response.status === 429 ? 429 : 502, "GEMINI_UPSTREAM_ERROR");
    const interaction = data?.interaction && typeof data.interaction === "object" ? data.interaction : data;
    const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
    const stepText = steps.filter(x => x?.type === "model_output" && Array.isArray(x.content)).flatMap(x => x.content).filter(x => x?.type === "text" && typeof x.text === "string").map(x => x.text).join("");
    const answer = (typeof interaction?.output_text === "string" ? interaction.output_text : stepText).trim();
    if (!answer || typeof interaction?.id !== "string" || (interaction.status && interaction.status !== "completed")) {
      throw fail("Google Gemini returned an incomplete response.", 502, "GEMINI_INVALID_RESPONSE");
    }
    return { answer, interactionId: interaction.id, model: safeModel(interaction.model, modelPattern) || model };
  }
  throw fail("Google Gemini models are temporarily unavailable.", lastStatus, "GEMINI_MODELS_UNAVAILABLE");
}

const SYNORA_SYSTEM_PROMPT = [
  "You are SYNORA, the AI assistant presented by the SYNORA application.",
  "Your identity is SYNORA. The underlying model or provider is an implementation detail.",
  "If explicitly asked which underlying model powers this conversation, answer accurately.",
  "Respond in the user's language and follow the requested format."
].join(" ");

async function callOpenRouter(messages, preferredModel = null) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw fail("OpenRouter is not configured.", 503, "OPENROUTER_NOT_CONFIGURED");
  const modelPattern = /^[A-Za-z0-9._:/-]{2,160}:free$/;
  const configured = safeModel(process.env.OPENROUTER_MODEL, modelPattern) || "baidu/ernie-5.5-flash-preview:free";
  const model = preferredModel === null ? configured : safeModel(preferredModel, modelPattern);
  if (!model) throw fail("Only verified free OpenRouter models are accepted.", 400, "OPENROUTER_MODEL_NOT_FREE");
  let response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "SYNORA" },
      body: JSON.stringify({ model, messages, max_tokens: 4096 }),
      signal: AbortSignal.timeout(60000)
    });
  } catch (error) {
    throw fail(error?.name === "TimeoutError" ? "OpenRouter request timed out." : "Could not connect to OpenRouter.", 502, "OPENROUTER_NETWORK_ERROR");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.error) {
    throw fail(response.status === 429 ? "OpenRouter rate limit reached." : `OpenRouter returned HTTP ${response.status}.`, response.status === 429 ? 429 : 502, "OPENROUTER_UPSTREAM_ERROR");
  }
  const answer = typeof data?.choices?.[0]?.message?.content === "string" ? data.choices[0].message.content.trim() : "";
  if (!answer) throw fail("OpenRouter returned an empty response.", 502, "OPENROUTER_INVALID_RESPONSE");
  return { answer, model: typeof data.model === "string" ? data.model : model };
}

export function providerStatus() {
  return [
    { id: "manus", label: "Manus", configured: Boolean(process.env.MANUS_API_KEY), capabilities: ["task.create", "task.continue", "task.messages"] },
    { id: "gemini", label: "Google Gemini", configured: Boolean(process.env.GEMINI_API_KEY), model: process.env.GEMINI_MODEL || "gemini-3.8-flash", capabilities: ["task.create", "task.continue", "task.messages"] },
    { id: "openrouter", label: "OpenRouter · مدل‌های رایگان", configured: Boolean(process.env.OPENROUTER_API_KEY), model: process.env.OPENROUTER_MODEL || "baidu/ernie-5.5-flash-preview:free", capabilities: ["task.create", "task.continue", "task.messages"], free_models_only: true }
  ];
}

export async function createPortableTask(providerId, { message, title, modelId }) {
  await ensureSchema();
  const taskId = (providerId === "gemini" ? "G" : "O") + newTaskId().slice(1);
  let result, model = null, interactionId = null;
  if (providerId === "gemini") {
    result = await callGemini(message);
    model = result.model;
    interactionId = result.interactionId;
  } else if (providerId === "openrouter") {
    result = await callOpenRouter([{ role: "system", content: SYNORA_SYSTEM_PROMPT }, { role: "user", content: message }], modelId || null);
    model = result.model;
  } else {
    throw fail("Unsupported portable provider.", 400, "PROVIDER_NOT_AVAILABLE");
  }
  const messages = [{ role: "user", content: message }, { role: "assistant", content: result.answer }];
  await database().query(
    "INSERT INTO synora_provider_tasks(task_id,provider_id,model_id,interaction_id,messages,answer) VALUES($1,$2,$3,$4,$5::jsonb,$6)",
    [taskId, providerId, model, interactionId, JSON.stringify(messages), result.answer]
  );
  return { task_id: taskId, task_title: title || (providerId === "gemini" ? "Google Gemini" : "OpenRouter"), model };
}

export async function continuePortableTask(taskId, message) {
  await ensureSchema();
  const found = await database().query("SELECT * FROM synora_provider_tasks WHERE task_id=$1", [taskId]);
  if (!found.rowCount) throw fail("Conversation was not found.", 404, "TASK_NOT_FOUND");
  const task = found.rows[0];
  let result, interactionId = task.interaction_id;
  if (task.provider_id === "gemini") {
    result = await callGemini(message, task.interaction_id, task.model_id);
    interactionId = result.interactionId;
  } else {
    const messages = [...task.messages, { role: "user", content: message }].slice(-80);
    while (messages.length && messages[0].role !== "user") messages.shift();
    result = await callOpenRouter([{ role: "system", content: SYNORA_SYSTEM_PROMPT }, ...messages], task.model_id);
  }
  const messages = [...task.messages, { role: "user", content: message }, { role: "assistant", content: result.answer }].slice(-80);
  while (messages.length && messages[0].role !== "user") messages.shift();
  await database().query(
    "UPDATE synora_provider_tasks SET interaction_id=$2,messages=$3::jsonb,answer=$4,updated_at=NOW() WHERE task_id=$1",
    [taskId, interactionId, JSON.stringify(messages), result.answer]
  );
  return { task_id: taskId, status: "completed", model: result.model };
}

export async function listPortableMessages(taskId) {
  await ensureSchema();
  const found = await database().query("SELECT messages,answer FROM synora_provider_tasks WHERE task_id=$1", [taskId]);
  if (!found.rowCount) throw fail("Conversation was not found.", 404, "TASK_NOT_FOUND");
  const messages = found.rows[0].messages || [];
  return {
    messages: messages.map(item => item.role === "user"
      ? { user_message: { content: item.content } }
      : { assistant_message: { delivery_kind: "final", content: { text: item.content } } }),
    has_more: false
  };
}

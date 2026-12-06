const PROVIDERS = Object.freeze({
  manus: Object.freeze({
    id: "manus",
    label: "Manus",
    mode: "agent",
    capabilities: ["project.build", "code.execute", "files.create", "media.generate", "task.track"],
    credential: "MANUS_API_KEY"
  }),
  gemini: Object.freeze({
    id: "gemini",
    label: "Google Gemini",
    mode: "text",
    capabilities: ["text.generate", "document.analyze"],
    credential: "GEMINI_API_KEY"
  }),
  openrouter: Object.freeze({
    id: "openrouter",
    label: "OpenRouter",
    mode: "text",
    capabilities: ["text.generate", "document.analyze"],
    credential: "OPENROUTER_API_KEY"
  }),
  groq: Object.freeze({
    id: "groq",
    label: "Groq",
    mode: "text",
    capabilities: ["text.generate", "document.analyze"],
    credential: "GROQ_API_KEY"
  }),
  deepseek: Object.freeze({
    id: "deepseek",
    label: "DeepSeek",
    mode: "planned",
    capabilities: [],
    credential: "DEEPSEEK_API_KEY"
  }),
  grok: Object.freeze({
    id: "grok",
    label: "Grok",
    mode: "planned",
    capabilities: [],
    credential: "XAI_API_KEY"
  }),
  chatgpt: Object.freeze({
    id: "chatgpt",
    label: "ChatGPT",
    mode: "planned",
    capabilities: [],
    credential: null
  }),
  claude: Object.freeze({
    id: "claude",
    label: "Claude",
    mode: "planned",
    capabilities: [],
    credential: "ANTHROPIC_API_KEY"
  })
});

function isConfigured(env, provider) {
  return Boolean(provider.credential && typeof env?.[provider.credential] === "string" && env[provider.credential].trim());
}

export function listProviders(env = {}) {
  return Object.values(PROVIDERS).map(provider => ({
    id: provider.id,
    label: provider.label,
    mode: provider.mode,
    capabilities: [...provider.capabilities],
    configured: isConfigured(env, provider),
    available: provider.id === "manus"
      ? isConfigured(env, provider)
      : provider.mode === "text" && isConfigured(env, provider)
  }));
}

function providerError(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

async function readJson(response, provider) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const status = response.status;
    const code = status === 429
      ? provider.toUpperCase() + "_RATE_LIMITED"
      : status === 401 || status === 403
        ? provider.toUpperCase() + "_AUTH_ERROR_" + status
        : status === 400 || status === 404
          ? provider.toUpperCase() + "_MODEL_OR_REQUEST_ERROR_" + status
          : provider.toUpperCase() + "_HTTP_ERROR_" + status;
    throw providerError(code, status);
  }
  return data;
}

export async function generateText(env, providerId, prompt, history = [], modelOverride = null) {
  const input = String(prompt || "").trim();
  if (!input) throw new TypeError("A non-empty prompt is required.");
  if (input.length > 18000) throw new RangeError("Prompt is too long.");

  if (providerId === "gemini") {
    const key = env?.GEMINI_API_KEY;
    if (typeof key !== "string" || !key.trim()) throw providerError("GEMINI_NOT_CONFIGURED");
    const configuredModel = String(modelOverride || env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
    // Gemini 2.5 Flash generation access ended on 2026-12-01; keep older Preview envs working via a safe model alias.
    const model = configuredModel === "gemini-2.5-flash" ? "gemini-3.5-flash-lite" : configuredModel;
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key.trim() },
      body: JSON.stringify({ contents: [...(Array.isArray(history) ? history.slice(-20).map(item => ({ role: item.role === "assistant" ? "model" : "user", parts: [{ text: String(item.content || "") }] })) : []), { role: "user", parts: [{ text: input }] }] }),
      signal: AbortSignal.timeout(30000)
    });
    const data = await readJson(response, "gemini");
    const text = (data.candidates || []).flatMap(candidate => candidate.content?.parts || []).map(part => part.text || "").join("\n").trim();
    if (!text) throw providerError("GEMINI_EMPTY_RESPONSE");
    return { provider: "gemini", model, text };
  }

  if (providerId === "groq") {
    const key = env?.GROQ_API_KEY;
    if (typeof key !== "string" || !key.trim()) throw providerError("GROQ_NOT_CONFIGURED");
    const model = String(modelOverride || env.GROQ_MODEL || "openai/gpt-oss-120b").trim();
    const messages = [
      ...(Array.isArray(history) ? history.slice(-40) : []),
      { role: "user", content: input }
    ];
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + key.trim()
      },
      body: JSON.stringify({ model, messages, temperature: 0.2 }),
      signal: AbortSignal.timeout(30000)
    });
    const data = await readJson(response, "groq");
    const text = String(data.choices?.[0]?.message?.content || "").trim();
    if (!text) throw providerError("GROQ_EMPTY_RESPONSE");
    return { provider: "groq", model: data.model || model, text };
  }

  if (providerId === "openrouter") {
    const key = env?.OPENROUTER_API_KEY;
    if (typeof key !== "string" || !key.trim()) throw providerError("OPENROUTER_NOT_CONFIGURED");
    // Keep routing explicitly on OpenRouter’s free model unless the operator selects another model.
    const model = String(modelOverride || env.OPENROUTER_MODEL || "openrouter/free").trim();
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + key.trim(),
        "http-referer": "https://synora.ai",
        "x-title": "SYNORA Telegram Hub"
      },
      body: JSON.stringify({ model, messages: [...(Array.isArray(history) ? history.slice(-40) : []), { role: "user", content: input }] }),
      signal: AbortSignal.timeout(30000)
    });
    const data = await readJson(response, "openrouter");
    const text = String(data.choices?.[0]?.message?.content || "").trim();
    if (!text) throw providerError("OPENROUTER_EMPTY_RESPONSE");
    return { provider: "openrouter", model: data.model || model, text };
  }

  throw providerError("PROVIDER_NOT_IMPLEMENTED");
}

export function getProvider(providerId) {
  return PROVIDERS[providerId] || null;
}

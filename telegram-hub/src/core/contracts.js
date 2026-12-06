/**
 * Versioned boundary contract for the SYNORA application core.
 * This module is deliberately transport-neutral: Telegram-specific objects,
 * credentials and runtime bindings must never cross this boundary.
 */
const PROVIDER_IDS = new Set(["manus", "gemini", "groq", "openrouter", "github-bridge", "deepseek", "grok", "chatgpt", "claude"]);

export function createCoreInput(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Core input must be an object.");
  }
  const text = String(value.text ?? "").trim();
  if (!text) throw new TypeError("Core input requires non-empty text.");

  const selectedProvider = String(value.selectedProvider ?? "auto").trim().toLowerCase();
  if (!["auto", ...PROVIDER_IDS].includes(selectedProvider)) {
    throw new TypeError("Core input contains an unsupported selectedProvider.");
  }
  if (value.providers != null && !Array.isArray(value.providers)) {
    throw new TypeError("Core input providers must be an array.");
  }

  const providers = (value.providers || []).map(provider => {
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) {
      throw new TypeError("Each provider descriptor must be an object.");
    }
    const id = String(provider.id || "").trim().toLowerCase();
    if (!id || !PROVIDER_IDS.has(id)) {
      throw new TypeError("Provider descriptor has an unsupported id.");
    }
    return Object.freeze({
      ...provider,
      id,
      available: provider.available === true,
      capabilities: Object.freeze(Array.isArray(provider.capabilities)
        ? provider.capabilities.map(String)
        : [])
    });
  });

  return Object.freeze({
    contractVersion: 1,
    text,
    explicitBridge: value.explicitBridge === true,
    selectedProvider,
    providers: Object.freeze(providers),
    context: Object.freeze({
      requestId: value.context?.requestId == null ? null : String(value.context.requestId),
      projectId: value.context?.projectId == null ? null : String(value.context.projectId),
      channel: value.context?.channel == null ? "unknown" : String(value.context.channel)
    })
  });
}

export function validateCoreOutput(plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    throw new TypeError("Core output must be an object.");
  }
  const requiredStrings = ["intent", "route", "provider", "reason"];
  for (const key of requiredStrings) {
    if (typeof plan[key] !== "string" || !plan[key]) {
      throw new TypeError("Core output is missing " + key + ".");
    }
  }
  if (!Array.isArray(plan.steps) || !Array.isArray(plan.expectedOutputs)
      || !Array.isArray(plan.requiredCapabilities)) {
    throw new TypeError("Core output contains an invalid execution contract.");
  }
  if (!plan.execution || typeof plan.execution !== "object") {
    throw new TypeError("Core output is missing execution metadata.");
  }
  return plan;
}

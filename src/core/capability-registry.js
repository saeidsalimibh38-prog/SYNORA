export const PROVIDER_REGISTRY = Object.freeze({
  manus: Object.freeze({
    id: "manus",
    label: "Manus",
    capabilities: Object.freeze(["task.create", "task.continue", "task.messages", "task.result"])
  }),
  gemini: Object.freeze({
    id: "gemini",
    label: "Google Gemini",
    capabilities: Object.freeze(["task.create", "task.continue", "task.messages", "task.result"])
  }),
  openrouter: Object.freeze({
    id: "openrouter",
    label: "OpenRouter · مدل‌های رایگان",
    capabilities: Object.freeze(["task.create", "task.continue", "task.messages", "task.result"])
  })
});

export function getProvider(providerId = "manus") {
  return PROVIDER_REGISTRY[providerId] || null;
}

export function listProviderCapabilities() {
  return Object.values(PROVIDER_REGISTRY).map(provider => ({
    id: provider.id,
    label: provider.label,
    capabilities: [...provider.capabilities]
  }));
}

export function providerSupports(providerId, capability) {
  const provider = getProvider(providerId);
  return Boolean(provider && typeof capability === "string" && provider.capabilities.includes(capability));
}

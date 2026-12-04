export const RETRYABLE_HTTP_STATUSES = Object.freeze([429, 500, 502, 503, 504]);

export const ERROR_CATEGORIES = Object.freeze({
  configuration: "configuration",
  provider: "provider",
  network: "network",
  validation: "validation",
  storage: "storage",
  unknown: "unknown"
});

export function isRetryableStatus(status) {
  return status === 429 || (Number.isInteger(status) && status >= 500 && status <= 599);
}

export function classifyError(error = {}) {
  const status = Number.isInteger(error.status) ? error.status : null;
  const code = typeof error.monitoringCode === "string" ? error.monitoringCode : "";
  const stage = typeof error.monitoringStage === "string" ? error.monitoringStage : "";
  let category = ERROR_CATEGORIES.unknown;
  if (stage === "configuration" || /NOT_CONFIGURED|CONFIGURATION/.test(code)) category = ERROR_CATEGORIES.configuration;
  else if (stage.includes("provider") || /^PROVIDER_|^MANUS_|^GEMINI_|^OPENROUTER_/.test(code)) category = ERROR_CATEGORIES.provider;
  else if (stage.includes("network") || /NETWORK|TIMEOUT/.test(code)) category = ERROR_CATEGORIES.network;
  else if (status !== null && status >= 400 && status < 500) category = ERROR_CATEGORIES.validation;
  else if (stage.includes("storage") || /STORAGE|KV_/.test(code)) category = ERROR_CATEGORIES.storage;
  return { category, status, retryable: typeof error.retryable === "boolean" ? error.retryable : isRetryableStatus(status) };
}

export function makePolicyError(message, details = {}) {
  const error = new Error(message);
  Object.assign(error, details);
  if (typeof error.retryable !== "boolean") error.retryable = isRetryableStatus(error.status);
  return error;
}

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{16,200}$/;

export const LEGACY_SAFE_RETRY_CODES = Object.freeze([
  "GEMINI_RATE_LIMITED", "GEMINI_HTTP_ERROR",
  "OPENROUTER_RATE_LIMITED", "OPENROUTER_HTTP_ERROR",
  "MANUS_RATE_LIMITED", "MANUS_HTTP_ERROR"
]);

export function isValidIdempotencyKey(value) {
  return typeof value === "string" && IDEMPOTENCY_KEY_PATTERN.test(value);
}

export function serializeFingerprint(value) {
  return JSON.stringify(value);
}

export function canRetryReservation(record, { operation, stalePendingMs, now = Date.now() } = {}) {
  if (!record || record.state === "completed") return false;
  if (record.last_error?.retryable === true) return true;
  if (LEGACY_SAFE_RETRY_CODES.includes(record.last_error?.code)) return true;
  const staleWindow = Number(stalePendingMs);
  return (operation === "image.generate" || operation === "image.edit") &&
    Number.isFinite(staleWindow) && staleWindow >= 60000 && staleWindow <= 900000 &&
    record.state === "pending" && now - (Number(record.created_at) || now) >= staleWindow;
}

export function parseManusEventTimestamp(value) {
  if (typeof value === "number" || (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()))) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isFreshManusCompletionEvent(event, detail, correctionSentAt) {
  const sentAt = parseManusEventTimestamp(correctionSentAt);
  if (!sentAt) return true;
  const eventAt = [
    event?.timestamp,
    event?.created_at,
    detail?.updated_at
  ].map(parseManusEventTimestamp).find(value => value > 0) || 0;
  return eventAt > sentAt;
}

export function parseManusEventTimestamp(value) {
  if (typeof value === "number" || (typeof value === "string" && /^\\d+(?:\\.\\d+)?$/.test(value.trim()))) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return 0;
    return numeric < 1e12 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function timestampCandidates(value) {
  if (!value || typeof value !== "object") return [];
  return [
    value.timestamp, value.created_at, value.updated_at,
    value.createdAt, value.updatedAt, value.completed_at,
    value.completedAt, value.stopped_at, value.stoppedAt
  ].map(parseManusEventTimestamp).filter(value => value > 0);
}

export function isFreshManusCompletionEvent(event, detail, correctionSentAt, canonicalDetail = null, messages = []) {
  const sentAt = parseManusEventTimestamp(correctionSentAt);
  if (!sentAt) return true;
  const timestamps = [
    ...timestampCandidates(event),
    ...timestampCandidates(detail),
    ...timestampCandidates(canonicalDetail?.task || canonicalDetail),
    ...(Array.isArray(messages) ? messages : [])
      .filter(item => item?.type === "assistant_message" || item?.role === "assistant")
      .flatMap(timestampCandidates)
  ];
  return timestamps.some(value => value > sentAt);
}

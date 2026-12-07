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
  // Manus listMessages wraps message data in assistant_message/user_message/message.
  // Read both envelope and payload timestamps, but only assistant messages count below.
  const sources = [
    value,
    value.assistant_message,
    value.user_message,
    value.message,
    value.data
  ].filter(item => item && typeof item === "object");
  return sources.flatMap(source => [
    source.timestamp, source.created_at, source.updated_at,
    source.createdAt, source.updatedAt, source.completed_at,
    source.completedAt, source.stopped_at, source.stoppedAt
  ]).map(parseManusEventTimestamp).filter(timestamp => timestamp > 0);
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

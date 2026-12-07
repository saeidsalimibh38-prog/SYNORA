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
  // Manus listMessages timestamps live on the message envelope. Some compatible
  // payloads also put them inside the message body, so inspect both shapes.
  // Do not use task.updated_at: Manus documents that it can change for edits
  // unrelated to a new assistant result, including after task.sendMessage.
  const sources = [
    value,
    value.assistant_message,
    value.user_message,
    value.message,
    value.data
  ].filter(item => item && typeof item === "object");
  return sources.flatMap(source => [
    source.timestamp, source.created_at, source.createdAt,
    source.completed_at, source.completedAt, source.stopped_at, source.stoppedAt
  ]).map(parseManusEventTimestamp).filter(timestamp => timestamp > 0);
}

export function isFreshManusCompletionEvent(event, detail, correctionSentAt, canonicalDetail = null, messages = []) {
  const sentAt = parseManusEventTimestamp(correctionSentAt);
  if (!sentAt) return true;
  // A task-level updated_at is only activity metadata, not proof that Manus
  // has produced a post-correction assistant result. Only event timestamps
  // and assistant-message timestamps can satisfy this freshness gate.
  const timestamps = [
    ...timestampCandidates(event),
    ...timestampCandidates(detail),
    ...(Array.isArray(messages) ? messages : [])
      .filter(item => item?.type === "assistant_message" || item?.role === "assistant")
      .flatMap(timestampCandidates)
  ];
  return timestamps.some(value => value > sentAt);
}

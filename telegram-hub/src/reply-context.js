const SYNORA_REPLY_MARKERS = [
  "━━ امضای پاسخ ━━",
  "🧠 مراحل اجرای SYNORA",
  "📌 شناسه پیگیری:"
];

export function extractRepliedAssistantText(message) {
  const raw = String(message?.text || message?.caption || "").trim();
  if (!raw) return "";
  let end = raw.length;
  for (const marker of SYNORA_REPLY_MARKERS) {
    const index = raw.indexOf(marker);
    if (index >= 0) end = Math.min(end, index);
  }
  return raw.slice(0, end).replace(/^بخش\s+\d+\s+از\s+\d+\s*\n/i, "").trim();
}

export function isSynoraReply(message) {
  const raw = String(message?.text || message?.caption || "");
  return SYNORA_REPLY_MARKERS.some(marker => raw.includes(marker));
}

/**
 * Builds cross-provider context from the actual Telegram reply payload first.
 * Durable job history is supplementary, never a prerequisite for carrying the
 * replied-to answer into the next model request.
 */
export function buildReplyHistory({ storedHistory = [], parentJob = null, replyMessage = null } = {}) {
  const history = Array.isArray(storedHistory) ? [...storedHistory] : [];
  const telegramAnswer = isSynoraReply(replyMessage) ? extractRepliedAssistantText(replyMessage) : "";
  const parentAnswer = String(parentJob?.resultMessage || "").trim();
  const answer = telegramAnswer || parentAnswer;
  if (!answer) return { history, source: "none", answerChars: 0, parentJobFound: Boolean(parentJob) };

  const parentRequest = String(parentJob?.text || "").trim();
  const pairAlreadyPresent = parentRequest && history.some((item, index) =>
    item?.role === "user" && String(item.content || "").trim() === parentRequest
    && history.slice(index + 1).some(next =>
      next?.role === "assistant" && String(next.content || "").trim() === answer));

  const answerAlreadyPresent = history.some(item =>
    item?.role === "assistant" && String(item.content || "").trim() === answer);

  if (!pairAlreadyPresent && !answerAlreadyPresent) {
    if (parentRequest) {
      history.push({ role: "user", content: parentRequest });
      history.push({ role: "assistant", content: answer });
    } else {
      // Gemini requires a user turn before a model turn. Clearly label the
      // quoted prior answer instead of fabricating the original user prompt.
      history.push({
        role: "user",
        content: "متن پاسخ قبلی SYNORA که کاربر اکنون به آن ارجاع داده است:\\n" + answer
      });
    }
  }
  return {
    history: history.slice(-40),
    source: telegramAnswer ? "telegram_reply_payload" : "durable_job_result",
    answerChars: answer.length,
    parentJobFound: Boolean(parentJob)
  };
}

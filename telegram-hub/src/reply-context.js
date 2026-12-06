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
 * Builds stored conversational history from the Telegram reply payload first.
 * The exact replied-to answer is also returned separately so it can be placed
 * in the current provider prompt, avoiding reliance on consecutive user turns
 * being interpreted as conversational history by every provider API.
 */
export function buildReplyHistory({ storedHistory = [], parentJob = null, replyMessage = null } = {}) {
  const history = Array.isArray(storedHistory) ? [...storedHistory] : [];
  const telegramAnswer = isSynoraReply(replyMessage) ? extractRepliedAssistantText(replyMessage) : "";
  const parentAnswer = String(parentJob?.resultMessage || "").trim();
  const answer = telegramAnswer || parentAnswer;
  if (!answer) return { history, source: "none", answer: "", answerChars: 0, parentJobFound: Boolean(parentJob) };

  const parentRequest = String(parentJob?.text || "").trim();
  const pairAlreadyPresent = parentRequest && history.some((item, index) =>
    item?.role === "user" && String(item.content || "").trim() === parentRequest
    && history.slice(index + 1).some(next =>
      next?.role === "assistant" && String(next.content || "").trim() === answer));

  const answerAlreadyPresent = history.some(item =>
    item?.role === "assistant" && String(item.content || "").trim() === answer);

  if (parentRequest && !pairAlreadyPresent && !answerAlreadyPresent) {
    history.push({ role: "user", content: parentRequest });
    history.push({ role: "assistant", content: answer });
  }

  return {
    history: history.slice(-40),
    source: telegramAnswer ? "telegram_reply_payload" : "durable_job_result",
    answer,
    answerChars: answer.length,
    parentJobFound: Boolean(parentJob)
  };
}

export function buildReplyPrompt(prompt, replyContext = {}) {
  const input = String(prompt || "").trim();
  const answer = String(replyContext?.answer || "").trim();
  if (!answer) return input;
  const quotedAnswer = answer.slice(0, 5500);
  return [
    "زمینهٔ مکالمه: کاربر در تلگرام مستقیماً به پاسخ قبلی SYNORA جواب داده است. متن زیر پاسخ قبلی است؛ آن را بخوان و درخواست فعلی را با توجه به آن پاسخ بده.",
    "متن دقیق پاسخ قبلی:",
    "<<<پایان‌نما-شروع>>>",
    quotedAnswer,
    "<<<پایان‌نما-پایان>>>",
    "درخواست فعلی کاربر:",
    input
  ].join("\n\n");
}

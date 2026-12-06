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

  let parentRequest = String(parentJob?.text || "").trim();
  // When the durable job lookup is unavailable, recover the original user
  // request from the stored conversation pair that precedes this exact answer.
  if (!parentRequest) {
    for (let index = history.length - 1; index >= 0; index--) {
      const item = history[index];
      if (item?.role !== "assistant" || String(item.content || "").trim() !== answer) continue;
      for (let previous = index - 1; previous >= 0; previous--) {
        if (history[previous]?.role === "user") {
          parentRequest = String(history[previous].content || "").trim();
          break;
        }
      }
      if (parentRequest) break;
    }
  }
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
    originalRequest: parentRequest,
    originalRequestChars: parentRequest.length,
    parentJobFound: Boolean(parentJob)
  };
}

export function buildReplyPrompt(prompt, replyContext = {}) {
  const input = String(prompt || "").trim();
  const answer = String(replyContext?.answer || "").trim();
  if (!answer) return input;
  const quotedAnswer = answer.slice(0, 5500);
  const originalRequest = String(replyContext?.originalRequest || "").trim().slice(0, 3500);
  return [
    "دستور قطعی برای ادامهٔ مکالمه: این پیام یک Reply واقعی به پاسخ قبلی SYNORA است. پاسخ قبلی در همین درخواست به‌صورت کامل در اختیار تو قرار گرفته است. هرگز ادعا نکن به آن دسترسی نداری یا از کاربر نخواه دوباره آن را بفرستد.",
    originalRequest ? "درخواست اصلی‌ای که پاسخ قبلی به آن داده شد:\n<<<درخواست-شروع>>>\n" + originalRequest + "\n<<<درخواست-پایان>>>" : "",
    "متن دقیق پاسخ قبلی SYNORA:\n<<<پاسخ-شروع>>>\n" + quotedAnswer + "\n<<<پاسخ-پایان>>>",
    "وظیفه: با استفاده از درخواست اصلی و پاسخ قبلی، سؤال فعلی را مستقیم جواب بده. اگر کاربر پرسیده موضوع گفت‌وگوی قبلی چه بوده، موضوع را از درخواست اصلی بیان کن؛ اگر درخواست اصلی در دسترس نیست، از محتوای پاسخ قبلی با احتیاط استنباط کن و محدودیت را شفاف بگو.",
    "درخواست فعلی کاربر:\n" + input
  ].filter(Boolean).join("\n\n");
}

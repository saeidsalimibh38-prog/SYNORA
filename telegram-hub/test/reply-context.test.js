import test from "node:test";
import assert from "node:assert/strict";
import { buildReplyHistory, buildReplyPrompt, extractRepliedAssistantText, isSynoraReply } from "../src/reply-context.js";

const groqAnswer = "خورشید در آسمان صبح می‌درخشد.";

test("Telegram reply payload is inserted verbatim into the current provider prompt without job lookup", () => {
  const replyMessage = {
    text: groqAnswer + "\n\n━━ امضای پاسخ ━━\n⚪ پاسخ‌دهنده: groq\n🧠 مراحل اجرای SYNORA\n🟢 تحویل نتیجه\n📌 شناسه پیگیری: 0bd0e10d-0167-4178-b0c0-e9b83d6568b5"
  };
  assert.equal(isSynoraReply(replyMessage), true);
  assert.equal(extractRepliedAssistantText(replyMessage), groqAnswer);
  const result = buildReplyHistory({ storedHistory: [], parentJob: null, replyMessage });
  assert.equal(result.source, "telegram_reply_payload");
  assert.equal(result.parentJobFound, false);
  assert.equal(result.answerChars, groqAnswer.length);
  assert.equal(result.history.length, 0);
  const prompt = buildReplyPrompt("پیام گروک درباره چه بود؟", result);
  assert.ok(prompt.includes(groqAnswer));
  assert.ok(prompt.includes("پیام گروک درباره چه بود؟"));
  assert.ok(prompt.indexOf(groqAnswer) < prompt.indexOf("درخواست فعلی کاربر:"));
});

test("durable parent job enriches history with the original user request", () => {
  const replyMessage = { text: groqAnswer + "\n\n━━ امضای پاسخ ━━\n⚪ پاسخ‌دهنده: groq" };
  const result = buildReplyHistory({
    storedHistory: [],
    parentJob: { text: "یک جمله پنج کلمه‌ای با خورشید بنویس", resultMessage: "stale or different stored answer" },
    replyMessage
  });
  assert.equal(result.source, "telegram_reply_payload");
  assert.deepEqual(result.history, [
    { role: "user", content: "یک جمله پنج کلمه‌ای با خورشید بنویس" },
    { role: "assistant", content: groqAnswer }
  ]);
});

test("reply history avoids duplicating an already stored exact exchange", () => {
  const result = buildReplyHistory({
    storedHistory: [
      { role: "user", content: "یک جمله پنج کلمه‌ای با خورشید بنویس" },
      { role: "assistant", content: groqAnswer }
    ],
    parentJob: { text: "یک جمله پنج کلمه‌ای با خورشید بنویس", resultMessage: groqAnswer },
    replyMessage: { text: groqAnswer + "\n\n━━ امضای پاسخ ━━" }
  });
  assert.equal(result.history.length, 2);
});

test("SYNORA reply marker is detectable even when its answer text is missing", () => {
  const replyMessage = { text: "━━ امضای پاسخ ━━\n⚪ پاسخ‌دهنده: groq" };
  assert.equal(isSynoraReply(replyMessage), true);
  assert.equal(buildReplyHistory({ replyMessage }).answerChars, 0);
});

test("ordinary Telegram replies are not misclassified as SYNORA context", () => {
  const replyMessage = { text: "This is an unrelated message." };
  assert.equal(isSynoraReply(replyMessage), false);
  const result = buildReplyHistory({ replyMessage });
  assert.equal(result.source, "none");
  assert.equal(result.history.length, 0);
  assert.equal(buildReplyPrompt("سؤال مستقل", result), "سؤال مستقل");
});

test("original user request is recovered from stored exchange when parent job lookup misses", () => {
  const originalRequest = "گروک بگو ۲+۳ میشه چند؟";
  const result = buildReplyHistory({
    storedHistory: [
      { role: "user", content: originalRequest },
      { role: "assistant", content: "۲ + ۳ برابر است با ۵." }
    ],
    parentJob: null,
    replyMessage: { text: "۲ + ۳ برابر است با ۵.\\n\\n━━ امضای پاسخ ━━\\n⚪ پاسخ‌دهنده: groq" }
  });
  assert.equal(result.originalRequest, originalRequest);
  assert.equal(result.originalRequestChars, originalRequest.length);
  const prompt = buildReplyPrompt("پیام گروک درباره چی بود؟", result);
  assert.ok(prompt.includes(originalRequest));
  assert.ok(prompt.includes("۲ + ۳ برابر است با ۵."));
  assert.ok(prompt.includes("هرگز ادعا نکن به آن دسترسی نداری"));
});

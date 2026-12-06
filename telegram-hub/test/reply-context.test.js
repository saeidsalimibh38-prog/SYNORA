import test from "node:test";
import assert from "node:assert/strict";
import { buildReplyHistory, extractRepliedAssistantText, isSynoraReply } from "../src/reply-context.js";

const groqAnswer = "در دلِ شب، نغمه‌ای می‌پیچد به باد،\nکه از دیارِ دهلوی، سرودِ آرامش است.\n\n«چون شمعی که می‌سوزد، بی‌صدا و بی‌پایان،\nنورِ دل می‌تابد، تا که صبح برآید».";

test("Telegram reply payload carries the exact previous provider answer without job lookup", () => {
  const replyMessage = {
    text: groqAnswer + "\n\n━━ امضای پاسخ ━━\n⚪ پاسخ‌دهنده: groq\n🧠 مراحل اجرای SYNORA\n🟢 تحویل نتیجه\n📌 شناسه پیگیری: 779f6c03-268a-451f-92b5-6735749f0c05"
  };
  assert.equal(isSynoraReply(replyMessage), true);
  assert.equal(extractRepliedAssistantText(replyMessage), groqAnswer);
  const result = buildReplyHistory({ storedHistory: [], parentJob: null, replyMessage });
  assert.equal(result.source, "telegram_reply_payload");
  assert.equal(result.parentJobFound, false);
  assert.equal(result.answerChars, groqAnswer.length);
  assert.equal(result.history.length, 1);
  assert.match(result.history[0].content, /متن پاسخ قبلی SYNORA/);
  assert.ok(result.history[0].content.includes(groqAnswer));
});

test("durable parent job enriches Telegram reply with the original user request", () => {
  const replyMessage = { text: groqAnswer + "\n\n━━ امضای پاسخ ━━\n⚪ پاسخ‌دهنده: groq" };
  const result = buildReplyHistory({
    storedHistory: [],
    parentJob: { text: "یک شعر کوتاه از دهلوی بگو", resultMessage: "stale or different stored answer" },
    replyMessage
  });
  assert.equal(result.source, "telegram_reply_payload");
  assert.deepEqual(result.history, [
    { role: "user", content: "یک شعر کوتاه از دهلوی بگو" },
    { role: "assistant", content: groqAnswer }
  ]);
});

test("reply history avoids duplicating an already stored exact exchange", () => {
  const result = buildReplyHistory({
    storedHistory: [
      { role: "user", content: "یک شعر کوتاه از دهلوی بگو" },
      { role: "assistant", content: groqAnswer }
    ],
    parentJob: { text: "یک شعر کوتاه از دهلوی بگو", resultMessage: groqAnswer },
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
});

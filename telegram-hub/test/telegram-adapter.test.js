import test from "node:test";
import assert from "node:assert/strict";
import { createTelegramCoreRequest } from "../src/core/telegram-adapter.js";

const update = {
  update_id: 81001,
  message: {
    message_id: 52,
    message_thread_id: 7,
    text: "Build a small Android app",
    from: { id: 12345, is_bot: false },
    chat: { id: -10098765, type: "supergroup" },
    reply_to_message: { message_id: 48 }
  }
};

test("Telegram adapter creates a transport-neutral request from an authorized message", () => {
  const request = createTelegramCoreRequest(update, { authorized: true });
  assert.equal(request.text, "Build a small Android app");
  assert.equal(request.channel, "telegram");
  assert.equal(request.actorId, "12345");
  assert.equal(request.conversationId, "-10098765");
  assert.equal(request.idempotencyKey, "telegram:update:81001");
  assert.equal(request.metadata.telegramThreadId, "7");
  assert.equal(request.metadata.telegramReplyToMessageId, "48");
  assert.equal("message" in request, false);
});

test("Telegram adapter refuses unverified, bot, command, and empty updates", () => {
  assert.equal(createTelegramCoreRequest(update), null);
  assert.equal(createTelegramCoreRequest({ ...update, message: { ...update.message, from: { id: 1, is_bot: true } } }, { authorized: true }), null);
  assert.equal(createTelegramCoreRequest({ ...update, message: { ...update.message, text: "/status job-1" } }, { authorized: true }), null);
  assert.equal(createTelegramCoreRequest({ ...update, message: { ...update.message, text: "" } }, { authorized: true }), null);
  assert.equal(createTelegramCoreRequest({ update_id: 1, edited_message: update.message }, { authorized: true }), null);
});

test("Telegram adapter supports media captions and requires stable Telegram IDs", () => {
  const captioned = {
    update_id: 81002,
    message: {
      message_id: 53,
      caption: "Please review this file",
      from: { id: 12345 },
      chat: { id: 12345, type: "private" }
    }
  };
  assert.equal(createTelegramCoreRequest(captioned, { authorized: true }).text, "Please review this file");
  assert.equal(createTelegramCoreRequest({ update_id: 2, message: { text: "hello", from: { id: 1 }, chat: { id: 1 } } }, { authorized: true }), null);
});

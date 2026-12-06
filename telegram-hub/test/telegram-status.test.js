import test from "node:test";
import assert from "node:assert/strict";
import { classifyTelegramEditFailure } from "../src/telegram-status.js";

test("Telegram message-not-modified is treated as an idempotent success", () => {
  assert.equal(classifyTelegramEditFailure({
    ok: false,
    description: "Bad Request: message is not modified"
  }), "unchanged");
});

test("only a missing Telegram message permits a replacement status message", () => {
  assert.equal(classifyTelegramEditFailure({
    ok: false,
    description: "Bad Request: message to edit not found"
  }), "not_found");
  assert.equal(classifyTelegramEditFailure({
    ok: false,
    description: "Bad Request: message can't be edited"
  }), "failed");
  assert.equal(classifyTelegramEditFailure({
    ok: false,
    description: "Internal Server Error"
  }), "failed");
});

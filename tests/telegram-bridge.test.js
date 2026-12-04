import test from "node:test";
import assert from "node:assert/strict";
import { buildTelegramBridgeIssueBody, extractTelegramBridgeChatId } from "../src/worker.js";

test("Telegram bridge issue body carries its chat routing marker", () => {
  const body = buildTelegramBridgeIssueBody("Build a small README ZIP", "-1001234567890");
  assert.ok(body.startsWith("<!-- SYNORA_MANUS_REQUEST -->"));
  assert.equal(extractTelegramBridgeChatId(body), "-1001234567890");
  assert.ok(body.endsWith("Build a small README ZIP"));
});

test("Telegram bridge marker is not inferred from unrelated issue text", () => {
  assert.equal(extractTelegramBridgeChatId("ordinary GitHub issue"), null);
});

test("Telegram bridge rejects empty or oversized prompts and invalid chat IDs", () => {
  assert.throws(() => buildTelegramBridgeIssueBody("", "12345"));
  assert.throws(() => buildTelegramBridgeIssueBody("hello", "not-a-chat"));
  assert.throws(() => buildTelegramBridgeIssueBody("x".repeat(30001), "12345"));
});

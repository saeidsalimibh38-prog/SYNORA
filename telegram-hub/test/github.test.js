import test from "node:test";
import assert from "node:assert/strict";
import { createTelegramInboxIssue } from "../src/github.js";

test("Telegram inbox creates a review-only GitHub issue with return markers", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      number: 123,
      html_url: "https://github.com/saeidsalimibh38-prog/SYNORA/issues/123"
    }), { status: 201, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await createTelegramInboxIssue(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      { job: { id: "job-123" }, chatId: "-5338351363", ownerId: "5777213371", text: "Build an Android app" }
    );
    const body = JSON.parse(captured.options.body);
    assert.equal(result.number, 123);
    assert.equal(captured.url, "https://api.github.com/repos/saeidsalimibh38-prog/SYNORA/issues");
    assert.equal(captured.options.headers.authorization, "Bearer test-token");
    assert.match(body.title, /^\\[SYNORA-INBOX\\]/);
    assert.match(body.body, /<!-- SYNORA_TELEGRAM_INBOX -->/);
    assert.match(body.body, /<!-- SYNORA_TELEGRAM_CHAT_ID:-5338351363 -->/);
    assert.match(body.body, /<!-- SYNORA_JOB_ID:job-123 -->/);
    assert.doesNotMatch(body.body, /<!-- SYNORA_MANUS_REQUEST -->/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub inbox rejects missing token without a network request", async () => {
  await assert.rejects(
    () => createTelegramInboxIssue({}, { job: { id: "job-1" }, chatId: "-1", ownerId: "2", text: "hello" }),
    error => error.code === "GITHUB_BRIDGE_NOT_CONFIGURED"
  );
});

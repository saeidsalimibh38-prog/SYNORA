import test from "node:test";
import assert from "node:assert/strict";
import { isFreshManusCompletionEvent, parseManusEventTimestamp } from "../src/manus-events.js";

test("Manus event timestamps accept ISO strings and Unix seconds", () => {
  assert.equal(parseManusEventTimestamp("2026-12-06T12:00:00.000Z"), Date.parse("2026-12-06T12:00:00.000Z"));
  assert.equal(parseManusEventTimestamp(1796558400), 1796558400000);
  assert.equal(parseManusEventTimestamp("1796558400"), 1796558400000);
  assert.equal(parseManusEventTimestamp("1796558400000"), 1796558400000);
});

test("accepts an event timestamp newer than the correction handoff", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    { timestamp: "2026-12-06T12:01:00.000Z" }, {}, sentAt
  ), true);
});

test("rejects a callback whose event and assistant-message timestamps predate correction", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    { timestamp: "2026-12-06T11:59:00.000Z" }, {}, sentAt,
    { task: { updated_at: "2026-12-06T11:59:30.000Z" } },
    [{ type: "assistant_message", timestamp: 1796558370000 }]
  ), false);
});

test("does not mistake a newer task.updated_at for a completed correction", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    {}, {}, sentAt, { task: { updated_at: "2026-12-06T12:02:00.000Z" } }
  ), false);
});

test("does not mistake a newer webhook task_detail.updated_at for a completed correction", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    {}, { updated_at: "2026-12-06T12:02:00.000Z" }, sentAt
  ), false);
});

test("accepts the official listMessages envelope timestamp on a new assistant message", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    {}, {}, sentAt, {}, [
      { type: "user_message", timestamp: 1796558580000, user_message: { content: "correction prompt" } },
      { type: "assistant_message", timestamp: 1796558640000, assistant_message: { content: "corrected result" } }
    ]
  ), true);
});

test("uses nested assistant_message timestamps when present in compatible payloads", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    {}, {}, sentAt, {}, [
      { type: "user_message", user_message: { created_at: "2026-12-06T12:03:00.000Z" } },
      { type: "assistant_message", assistant_message: { created_at: "2026-12-06T12:04:00.000Z" } }
    ]
  ), true);
});

test("does not treat a post-correction user message as a completed assistant result", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    {}, {}, sentAt, {}, [
      { type: "user_message", timestamp: 1796558580000, user_message: { content: "correction prompt" } }
    ]
  ), false);
});

test("supports a nested message envelope while preserving the assistant-only filter", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    {}, {}, sentAt, {}, [
      { role: "assistant", message: { createdAt: "2026-12-06T12:04:00.000Z" } }
    ]
  ), true);
});

test("missing timestamps remain unverified rather than being accepted", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent({}, {}, sentAt), false);
  assert.equal(isFreshManusCompletionEvent({}, {}, 0), true);
});

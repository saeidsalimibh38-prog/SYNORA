import test from "node:test";
import assert from "node:assert/strict";
import { isFreshManusCompletionEvent, parseManusEventTimestamp } from "../src/manus-events.js";

test("Manus event timestamps accept ISO strings and Unix seconds", () => {
  assert.equal(parseManusEventTimestamp("2026-12-06T12:00:00.000Z"), Date.parse("2026-12-06T12:00:00.000Z"));
  assert.equal(parseManusEventTimestamp(1796558400), 1796558400000);
});

test("only a completion event newer than the correction handoff is accepted", () => {
  const sentAt = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(isFreshManusCompletionEvent(
    { timestamp: "2026-12-06T12:01:00.000Z" }, {}, sentAt
  ), true);
  assert.equal(isFreshManusCompletionEvent(
    { timestamp: "2026-12-06T11:59:00.000Z" }, {}, sentAt
  ), false);
  assert.equal(isFreshManusCompletionEvent({}, {}, sentAt), false);
  assert.equal(isFreshManusCompletionEvent({}, {}, 0), true);
});

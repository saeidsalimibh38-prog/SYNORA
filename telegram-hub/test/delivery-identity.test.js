import test from "node:test";
import assert from "node:assert/strict";
import { manusDeliveryIdentity } from "../src/delivery-identity.js";

test("webhook and recovery use the same stable delivery identity", () => {
  const detail = { updated_at: "2026-12-05T12:00:00Z" };
  const webhook = manusDeliveryIdentity("task-123", detail);
  const recovery = manusDeliveryIdentity("task-123", detail);
  assert.deepEqual(webhook, recovery);
  assert.equal(webhook.deliveryBase, "manus:task-123:2026-12-05T12:00:00Z");
  assert.equal(webhook.eventId, "recovery:task-123:2026-12-05T12:00:00Z");
});

test("missing timestamps use the same terminal fallback in both paths", () => {
  const webhook = manusDeliveryIdentity("task-456", {});
  const recovery = manusDeliveryIdentity("task-456", {});
  assert.deepEqual(webhook, recovery);
  assert.equal(webhook.deliveryBase, "manus:task-456:terminal");
});

test("message and file delivery keys remain distinct within one task result", () => {
  const { deliveryBase } = manusDeliveryIdentity("task-789", { completed_at: "done-at" });
  const messageKey = deliveryBase + ":message";
  const fileKey = deliveryBase + ":file:0";
  const secondFileKey = deliveryBase + ":file:1";
  assert.equal(new Set([messageKey, fileKey, secondFileKey]).size, 3);
});

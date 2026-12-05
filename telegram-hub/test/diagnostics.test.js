import test from "node:test";
import assert from "node:assert/strict";
import { scopeDiagnosticsToJob } from "../src/diagnostics.js";

const job = { id: "job-new", text: "یک ویدئوی سینمایی ۵ ثانیه‌ای بساز", createdAt: 2000 };
const msg = (type, content, timestamp) => ({
  type, timestamp, user_message: type === "user_message" ? { content } : undefined,
  assistant_message: type === "assistant_message" ? { content } : undefined
});

test("scopes task history to the selected request boundary, excluding older task events", () => {
  const history = [
    msg("assistant_message", "پاسخ درخواست جدید", 4000),
    msg("tool_used", "", 3500),
    msg("user_message", job.text, 3000),
    msg("assistant_message", "پاسخ قدیمی", 1500),
    msg("user_message", "درخواست قبلی", 1000)
  ];
  const result = scopeDiagnosticsToJob(history, [{ timestamp: 4000 }, { timestamp: 1000 }], job);
  assert.deepEqual(result.messages, history.slice(0, 3));
  assert.deepEqual(result.webhookEvents, [{ timestamp: 4000 }]);
  assert.equal(result.matchedBy, "شناسه متن درخواست");
});

test("falls back to request creation time when Manus request text is not present", () => {
  const history = [msg("assistant_message", "new", 3000), msg("assistant_message", "old", 1000)];
  const result = scopeDiagnosticsToJob(history, [], job);
  assert.deepEqual(result.messages, [history[0]]);
  assert.equal(result.matchedBy, "زمان ثبت درخواست");
});

test("fails closed instead of showing unrelated history without a usable job timestamp", () => {
  const history = [msg("assistant_message", "unrelated", 1000)];
  const result = scopeDiagnosticsToJob(history, [{ timestamp: 1000 }], { text: "missing", createdAt: null });
  assert.deepEqual(result.messages, []);
  assert.deepEqual(result.webhookEvents, []);
  assert.equal(result.matchedBy, "بدون تطبیق قابل اعتماد");
});

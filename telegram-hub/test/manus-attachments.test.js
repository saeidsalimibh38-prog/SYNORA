import test from "node:test";
import assert from "node:assert/strict";
import { latestAssistantAttachmentSet } from "../src/manus-attachments.js";

test("uses attachments from the newest assistant response, not an older one", () => {
  const messages = [
    { type: "assistant_message", assistant_message: { content: "new", attachments: [{ file_name: "v2.zip" }] } },
    { type: "assistant_message", assistant_message: { content: "old", attachments: [{ file_name: "v1.zip" }] } }
  ];
  const result = latestAssistantAttachmentSet(messages);
  assert.equal(result.found, true);
  assert.deepEqual(result.attachments.map(item => item.file_name), ["v2.zip"]);
});

test("does not fall back to stale task attachments when newest assistant response has no file", () => {
  const messages = [
    { type: "assistant_message", assistant_message: { content: "Correction explanation only", attachments: [] } },
    { type: "assistant_message", assistant_message: { content: "old", attachments: [{ file_name: "v1.zip" }] } }
  ];
  const result = latestAssistantAttachmentSet(messages);
  assert.equal(result.found, true);
  assert.deepEqual(result.attachments, []);
});

test("allows task-level fallback only when no assistant response exists in history", () => {
  const result = latestAssistantAttachmentSet([{ type: "user_message", user_message: { content: "Build it" } }]);
  assert.equal(result.found, false);
  assert.deepEqual(result.attachments, []);
});

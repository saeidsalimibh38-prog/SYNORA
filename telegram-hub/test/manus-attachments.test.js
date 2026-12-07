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


test("recovers artifact attachments from earlier assistant events when final status event is text-only", async () => {
  const { resolveManusAttachments } = await import("../src/manus-attachments.js");
  const messages = [
    { type: "assistant_message", assistant_message: { content: "Done", attachments: [] } },
    { type: "assistant_message", assistant_message: { content: "Created the file", attachments: [{ file_name: "result.zip", url: "https://cdn.manuscdn.com/result.zip" }] } }
  ];
  const result = resolveManusAttachments([], messages, true);
  assert.deepEqual(result.map(item => item.file_name), ["result.zip"]);
});

test("does not resurrect old attachments for ordinary text-only conversations", async () => {
  const { resolveManusAttachments } = await import("../src/manus-attachments.js");
  const messages = [
    { type: "assistant_message", assistant_message: { content: "Ready", attachments: [] } },
    { type: "assistant_message", assistant_message: { content: "Old file", attachments: [{ file_name: "old.zip", url: "https://cdn.manuscdn.com/old.zip" }] } }
  ];
  assert.deepEqual(resolveManusAttachments([], messages, false), []);
});

test("uses task-level attachment metadata as fallback for artifact requests", async () => {
  const { resolveManusAttachments } = await import("../src/manus-attachments.js");
  const result = resolveManusAttachments([{ file_name: "result.apk", url: "https://cdn.manuscdn.com/result.apk" }],
    [{ type: "assistant_message", assistant_message: { content: "Finished", attachments: [] } }], true);
  assert.equal(result.length, 1);
  assert.equal(result[0].file_name, "result.apk");
});

import test from "node:test";
import assert from "node:assert/strict";
import { deliverHubJob } from "../src/core/delivery.js";

function fixture() {
  let delivery = null;
  const jobs = {
    async claimDelivery(jobId, eventId) {
      if (delivery) return { acquired: false, reason: "delivery_already_claimed" };
      delivery = { status: "sending", eventId };
      return { acquired: true };
    },
    async finishDelivery(jobId, eventId, result) {
      assert.equal(delivery.eventId, eventId);
      delivery = { ...delivery, ...structuredClone(result) };
      return delivery;
    },
    get delivery() { return delivery; }
  };
  const job = {
    id: "hub-1",
    status: "succeeded",
    request: { conversationId: "-100123" },
    output: {
      text: "ساخت پروژه کامل شد.",
      artifacts: [
        { name: "app.zip", mimeType: "application/zip", size: 123, uri: "https://cdn.manuscdn.com/app.zip" },
        { name: "notes.txt", mimeType: "text/plain", size: 12, uri: null }
      ]
    }
  };
  return { jobs, job };
}

test("completed Hub output and available artifacts are delivered once", async () => {
  const { jobs, job } = fixture();
  const messages = [];
  const files = [];
  const result = await deliverHubJob({
    job, jobs,
    sendText: async (chatId, text) => messages.push({ chatId, text }),
    sendArtifact: async (chatId, file) => files.push({ chatId, file }),
    clock: () => 99
  });
  assert.equal(result.delivered, true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].chatId, "-100123");
  assert.match(messages[0].text, /ساخت پروژه کامل شد/);
  assert.equal(files.length, 1);
  assert.equal(files[0].file.file_name, "app.zip");
  assert.equal(jobs.delivery.status, "delivered");
  const duplicate = await deliverHubJob({ job, jobs, sendText: async () => assert.fail("duplicate text"), sendArtifact: async () => assert.fail("duplicate file") });
  assert.equal(duplicate.skipped, true);
});

test("ambiguous delivery failures are marked for review and are not retried", async () => {
  const { jobs, job } = fixture();
  const result = await deliverHubJob({
    job, jobs,
    sendText: async () => { throw new Error("network_timeout"); },
    sendArtifact: async () => {}
  });
  assert.equal(result.reviewRequired, true);
  assert.equal(jobs.delivery.status, "review");
  const repeated = await deliverHubJob({ job, jobs, sendText: async () => assert.fail("must not retry"), sendArtifact: async () => {} });
  assert.equal(repeated.skipped, true);
});

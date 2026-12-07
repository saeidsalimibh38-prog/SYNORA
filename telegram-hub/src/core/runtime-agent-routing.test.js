import test from "node:test";
import assert from "node:assert/strict";
import { createHubRuntime } from "./runtime.js";

function memoryJobs() {
  const records = new Map();
  return {
    async createOrGet(job) {
      records.set(job.id, structuredClone(job));
      return { job: structuredClone(job), duplicate: false };
    },
    async get(id) {
      const job = records.get(id);
      return job ? structuredClone(job) : null;
    },
    async update(id, patch) {
      const job = { ...records.get(id), ...structuredClone(patch) };
      records.set(id, job);
      return structuredClone(job);
    },
    async claimRun(id) {
      const job = records.get(id);
      if (!job || job.status !== "queued") return false;
      records.set(id, { ...job, status: "running" });
      return true;
    },
    async completeOnce(id, eventId, patch) {
      const job = { ...records.get(id), ...structuredClone(patch) };
      records.set(id, job);
      return { job: structuredClone(job), duplicate: false };
    }
  };
}

test("Hub routes ordinary conversation to an available text agent", async () => {
  let generated = null;
  const runtime = createHubRuntime(
    { GEMINI_API_KEY: "test-key" },
    "owner-1",
    {
      jobs: memoryJobs(),
      generate: async (_env, provider, prompt) => {
        generated = { provider, prompt };
        return { provider, model: "test-model", text: "سلام! چطور می‌توانم کمک کنم؟" };
      },
      createId: () => "job-text-1",
      clock: () => 1000
    }
  );

  const submitted = await runtime.kernel.submit({
    text: "سلام",
    channel: "telegram",
    actorId: "owner-1",
    conversationId: "chat-1"
  });
  assert.equal(submitted.job.plan.route, "gemini");
  assert.equal(submitted.job.plan.provider, "gemini");

  const result = await runtime.kernel.run(submitted.job.id);
  assert.equal(generated.provider, "gemini");
  assert.equal(generated.prompt, "سلام");
  assert.equal(result.job.status, "succeeded");
  assert.equal(result.job.output.text, "سلام! چطور می‌توانم کمک کنم؟");
});

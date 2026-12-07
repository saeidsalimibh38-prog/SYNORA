import test from "node:test";
import assert from "node:assert/strict";
import { createHubRuntime } from "../src/core/runtime.js";

function memoryStore() {
  const rows = new Map();
  const keys = new Map();
  return {
    async createOrGet(job) {
      const key = job.request.idempotencyKey;
      if (key && keys.has(key)) return { job: structuredClone(rows.get(keys.get(key))), duplicate: true };
      rows.set(job.id, structuredClone(job));
      if (key) keys.set(key, job.id);
      return { job: structuredClone(job), duplicate: false };
    },
    async get(id) { return structuredClone(rows.get(id) || null); },
    async update(id, patch) {
      const next = { ...rows.get(id), ...structuredClone(patch) };
      rows.set(id, next);
      return structuredClone(next);
    },
    async claimRun(id) {
      const row = rows.get(id);
      if (!row || row.status !== "queued") return false;
      rows.set(id, { ...row, status: "running" });
      return true;
    },
    async completeOnce(id, eventId, patch) {
      const row = rows.get(id);
      const next = { ...row, ...structuredClone(patch) };
      rows.set(id, next);
      return { job: structuredClone(next), duplicate: false };
    },
    async listWaiting() { return [...rows.values()].filter(row => row.status === "waiting_agent"); }
  };
}

test("Preview runtime plans and starts an owner-scoped Manus job through the kernel", async () => {
  const jobs = memoryStore();
  const createdTasks = [];
  const runtime = createHubRuntime({ MANUS_API_KEY: "test-only" }, "owner-123", {
    jobs,
    createId: () => "hub-job-1",
    clock: () => 1000,
    manus: {
      async createTask(input) {
        createdTasks.push(input);
        return { task_id: "mock-manus-task-1" };
      }
    }
  });

  const submitted = await runtime.kernel.submit({
    text: "Build an Android app",
    channel: "telegram",
    actorId: "owner-123",
    idempotencyKey: "telegram:update:1"
  });
  assert.equal(submitted.job.status, "queued");
  const started = await runtime.kernel.run(submitted.job.id);
  assert.equal(started.job.status, "waiting_agent");
  assert.equal(started.job.externalTaskId, "mock-manus-task-1");
  assert.equal(createdTasks.length, 1);
  assert.equal(createdTasks[0].text, "Build an Android app");
});

test("Preview runtime routes ordinary conversation to the configured text agent", async () => {
  const jobs = memoryStore();
  let generated = null;
  const runtime = createHubRuntime({ GEMINI_API_KEY: "test-only" }, "owner-123", {
    jobs,
    generate: async (_env, provider, prompt) => {
      generated = { provider, prompt };
      return { provider, model: "mock-model", text: "A Durable Object is a stateful Cloudflare object." };
    },
    createId: () => "hub-text-job-1",
    clock: () => 2000,
    manus: { async createTask() { throw new Error("must_not_run"); } }
  });
  const submitted = await runtime.kernel.submit({
    text: "What is a Durable Object?",
    channel: "telegram",
    actorId: "owner-123"
  });
  assert.equal(submitted.job.plan.route, "gemini");
  const result = await runtime.kernel.run(submitted.job.id);
  assert.equal(generated.provider, "gemini");
  assert.equal(generated.prompt, "What is a Durable Object?");
  assert.equal(result.job.status, "succeeded");
  assert.match(result.job.output.text, /stateful Cloudflare object/);
  assert.equal((await jobs.listWaiting()).length, 0);
});

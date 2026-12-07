import test from "node:test";
import assert from "node:assert/strict";
import { createHubKernel, HUB_JOB_STATES } from "../src/core/kernel.js";

function memoryStore() {
  const records = new Map();
  const idempotency = new Map();
  const completions = new Set();
  return {
    async createOrGet(job) {
      const existingId = job.request.idempotencyKey ? idempotency.get(job.request.idempotencyKey) : null;
      if (existingId) return { job: structuredClone(records.get(existingId)), duplicate: true };
      records.set(job.id, structuredClone(job));
      if (job.request.idempotencyKey) idempotency.set(job.request.idempotencyKey, job.id);
      return { job: structuredClone(job), duplicate: false };
    },
    async get(id) { return records.has(id) ? structuredClone(records.get(id)) : null; },
    async update(id, patch) {
      const current = records.get(id);
      if (!current) throw new Error("NOT_FOUND");
      const next = { ...current, ...structuredClone(patch) };
      records.set(id, next);
      return structuredClone(next);
    },
    async claimRun(id) {
      const current = records.get(id);
      if (!current || current.status !== "queued") return false;
      records.set(id, { ...current, status: "running" });
      return true;
    },
    async completeOnce(id, eventId, patch) {
      const current = records.get(id);
      if (!current) throw new Error("HUB_JOB_NOT_FOUND");
      const key = id + ":" + eventId;
      if (completions.has(id)) return { job: structuredClone(current), duplicate: true };
      if (current.status !== "waiting_agent") throw new Error("HUB_JOB_NOT_WAITING_FOR_AGENT");
      const next = { ...current, ...structuredClone(patch) };
      records.set(id, next);
      completions.add(id);
      completions.add(key);
      return { job: structuredClone(next), duplicate: false };
    }
  };
}

function fixture(start) {
  const jobs = memoryStore();
  let nextId = 0;
  const kernel = createHubKernel({
    planner: { async plan() {
      return { intent: "project.build", route: "manus", provider: "manus", requiredCapabilities: ["project.build"], expectedOutputs: ["source_project"] };
    } },
    agents: { async get(id) { return id === "manus" ? { id, capabilities: ["project.build"], start } : null; } },
    jobs,
    createId: () => "job-" + (++nextId),
    clock: () => 1000
  });
  return { kernel, jobs };
}

test("hub kernel accepts transport-neutral requests and completes synchronous work", async () => {
  const { kernel } = fixture(async () => ({ status: "completed", output: { text: "Done", artifacts: [{ name: "app.zip", size: 12 }] } }));
  const submitted = await kernel.submit({ text: "Build an app", channel: "telegram", actorId: "owner-1" });
  assert.equal(submitted.job.status, "queued");
  const result = await kernel.run(submitted.job.id);
  assert.equal(result.job.status, "succeeded");
  assert.equal(result.job.output.text, "Done");
  assert.equal(result.job.output.artifacts[0].name, "app.zip");
});

test("idempotency key returns the existing job instead of creating another", async () => {
  const { kernel } = fixture(async () => ({ status: "completed", output: { text: "ok" } }));
  const first = await kernel.submit({ text: "Build", idempotencyKey: "same-request" });
  const second = await kernel.submit({ text: "Build again", idempotencyKey: "same-request" });
  assert.equal(second.duplicate, true);
  assert.equal(second.job.id, first.job.id);
});

test("asynchronous agents resume the same job from an external event", async () => {
  const { kernel } = fixture(async () => ({ status: "pending", externalTaskId: "manus-task-42" }));
  const submitted = await kernel.submit({ text: "Build", channel: "api" });
  const running = await kernel.run(submitted.job.id);
  assert.equal(running.job.status, "waiting_agent");
  assert.equal(running.job.externalTaskId, "manus-task-42");
  const done = await kernel.complete(submitted.job.id, { eventId: "event-1", output: { text: "Finished" } });
  assert.equal(done.job.status, "succeeded");
  assert.equal(done.job.output.text, "Finished");
  const duplicate = await kernel.complete(submitted.job.id, { eventId: "event-1", output: { text: "Finished" } });
  assert.equal(duplicate.duplicate, true);
});

test("hub kernel rejects unavailable capabilities before creating a job", async () => {
  const bad = createHubKernel({
    planner: { async plan() { return { intent: "build", route: "manus", provider: "manus", requiredCapabilities: ["video.generate"] }; } },
    agents: { async get(id) { return { id, capabilities: ["project.build"], start: async () => ({ status: "completed", output: {} }) }; } },
    jobs: memoryStore(),
    createId: () => "bad-job"
  });
  await assert.rejects(() => bad.submit({ text: "Generate video" }), /HUB_AGENT_CAPABILITY_MISMATCH/);
});

test("hub kernel exposes stable lifecycle states", () => {
  assert.deepEqual(HUB_JOB_STATES, ["queued", "running", "waiting_agent", "succeeded", "failed"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  LIFECYCLE_STATES,
  canTransitionJob,
  createLifecycleRecord,
  isTerminalJobState,
  transitionJob
} from "../src/core/job-lifecycle.js";

test("creates a deterministic accepted job record without persistence", () => {
  const job = createLifecycleRecord({ jobId: "job-001", providerId: "manus", operation: "task.create", now: 1000 });
  assert.deepEqual(job, {
    job_id: "job-001", provider_id: "manus", operation: "task.create",
    state: "accepted", progress: 0, created_at: 1000, updated_at: 1000,
    started_at: null, finished_at: null
  });
  assert.equal(Object.isFrozen(job), true);
  assert.throws(() => createLifecycleRecord({ jobId: "" }), /jobId/);
});

test("allows only explicit forward lifecycle transitions", () => {
  assert.deepEqual(LIFECYCLE_STATES, ["accepted", "queued", "running", "waiting", "succeeded", "failed", "cancelled"]);
  assert.equal(canTransitionJob("accepted", "queued"), true);
  assert.equal(canTransitionJob("running", "waiting"), true);
  assert.equal(canTransitionJob("waiting", "running"), true);
  assert.equal(canTransitionJob("succeeded", "running"), false);
  assert.equal(canTransitionJob("queued", "succeeded"), false);
  assert.equal(canTransitionJob("unknown", "running"), false);
});

test("records timestamps and progress while running, waiting and resuming", () => {
  const accepted = createLifecycleRecord({ jobId: "job-002", now: 10 });
  const queued = transitionJob(accepted, "queued", { now: 11 });
  const running = transitionJob(queued, "running", { now: 12, progress: 25 });
  const waiting = transitionJob(running, "waiting", { now: 13, progress: 60 });
  const resumed = transitionJob(waiting, "running", { now: 14, progress: 70 });
  assert.equal(running.started_at, 12);
  assert.equal(waiting.started_at, 12);
  assert.equal(resumed.started_at, 12);
  assert.equal(resumed.progress, 70);
  assert.equal(resumed.updated_at, 14);
  assert.equal(resumed.finished_at, null);
  assert.equal(accepted.state, "accepted");
});

test("terminal states are immutable and successful jobs finish at 100 percent", () => {
  const job = createLifecycleRecord({ jobId: "job-003", now: 1 });
  const running = transitionJob(job, "running", { now: 2, progress: 80 });
  const succeeded = transitionJob(running, "succeeded", { now: 3 });
  assert.equal(succeeded.progress, 100);
  assert.equal(succeeded.finished_at, 3);
  assert.equal(isTerminalJobState("succeeded"), true);
  assert.equal(isTerminalJobState("failed"), true);
  assert.equal(isTerminalJobState("cancelled"), true);
  assert.throws(() => transitionJob(succeeded, "running", { now: 4 }), /Invalid job state transition/);
});

test("rejects backwards time, backwards progress and invalid failure metadata", () => {
  const job = createLifecycleRecord({ jobId: "job-004", now: 10 });
  const running = transitionJob(job, "running", { now: 11, progress: 40 });
  assert.throws(() => transitionJob(running, "waiting", { now: 9 }), /timestamp/);
  assert.throws(() => transitionJob(running, "waiting", { now: 12, progress: 20 }), /progress/);
  assert.throws(() => transitionJob(running, "failed", { now: 12, errorCode: "" }), /errorCode/);
  const failed = transitionJob(running, "failed", { now: 12, errorCode: "PROVIDER_TIMEOUT" });
  assert.equal(failed.error_code, "PROVIDER_TIMEOUT");
  assert.equal(failed.finished_at, 12);
});


class MemoryStorage {
  constructor() { this.values = new Map(); }
  async get(key) { return this.values.get(key) ?? null; }
  async transaction(callback) {
    const txn = {
      get: async key => this.values.get(key) ?? null,
      put: async (key, value) => { this.values.set(key, value); }
    };
    return callback(txn);
  }
}

test("persists jobs atomically, prevents duplicate creation and reads by id", async () => {
  const { createPersistedJob, readPersistedJob } = await import("../src/core/job-lifecycle.js");
  const storage = new MemoryStorage();
  const record = createLifecycleRecord({ jobId: "persist-001", now: 100 });
  const first = await createPersistedJob(storage, record);
  const duplicate = await createPersistedJob(storage, record);
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.deepEqual(await readPersistedJob(storage, "persist-001"), record);
  assert.equal(await readPersistedJob(storage, "missing"), null);
});

test("persists lifecycle transitions transactionally and rejects invalid transitions", async () => {
  const { createPersistedJob, transitionPersistedJob, readPersistedJob } = await import("../src/core/job-lifecycle.js");
  const storage = new MemoryStorage();
  await createPersistedJob(storage, createLifecycleRecord({ jobId: "persist-002", now: 100 }));
  const running = await transitionPersistedJob(storage, "persist-002", "running", { now: 110, progress: 10 });
  assert.equal(running.state, "running");
  assert.equal((await readPersistedJob(storage, "persist-002")).progress, 10);
  await assert.rejects(() => transitionPersistedJob(storage, "persist-002", "accepted", { now: 120 }), /Invalid job state transition/);
  assert.equal(await transitionPersistedJob(storage, "missing", "running", { now: 120 }), null);
});

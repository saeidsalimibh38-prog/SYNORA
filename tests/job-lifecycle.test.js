import test from "node:test";
import assert from "node:assert/strict";
import {
  LIFECYCLE_STATES,
  canTransitionJob,
  createLifecycleRecord,
  createPersistedJob,
  readPersistedJob,
  isTerminalJobState,
  transitionJob,
  transitionPersistedJob,
  recoverStaleJobs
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
  async list({ prefix = "", limit = 1000 } = {}) {
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix)).slice(0, limit));
  }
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


test("recovers stale running jobs into waiting without replaying provider execution", async () => {
  const storage = new MemoryStorage();
  const tracked = createLifecycleRecord({ jobId: "recover-001", now: 100 });
  const unknown = createLifecycleRecord({ jobId: "recover-002", now: 100 });
  await createPersistedJob(storage, tracked);
  await createPersistedJob(storage, unknown);
  await transitionPersistedJob(storage, "recover-001", "running", { now: 110 });
  await transitionPersistedJob(storage, "recover-001", "waiting", { now: 120, taskId: "task-abc-123" });
  await transitionPersistedJob(storage, "recover-001", "running", { now: 130 });
  await transitionPersistedJob(storage, "recover-002", "running", { now: 110 });
  const result = await recoverStaleJobs(storage, { now: 200000, staleAfterMs: 60000 });
  assert.equal(result.recovered_count, 2);
  const byId = Object.fromEntries(result.recovered.map(job => [job.job_id, job]));
  assert.equal(byId["recover-001"].state, "waiting");
  assert.equal(byId["recover-001"].task_id, "task-abc-123");
  assert.equal(byId["recover-001"].recovery_status, "tracked");
  assert.equal(byId["recover-002"].state, "waiting");
  assert.equal(byId["recover-002"].recovery_status, "outcome_unknown");
  assert.equal((await readPersistedJob(storage, "recover-002")).state, "waiting");
  await assert.rejects(() => recoverStaleJobs(storage, { now: 200000, staleAfterMs: 1000 }), /recovery time/);
});


test("Durable Object schedules alarms and automatically recovers stale running jobs", async () => {
  const { IdempotencyStore } = await import("../src/worker.js");
  class AlarmStorage extends MemoryStorage {
    constructor() { super(); this.alarmAt = null; }
    async getAlarm() { return this.alarmAt; }
    async setAlarm(timestamp) { this.alarmAt = timestamp; }
    async deleteAlarm() { this.alarmAt = null; }
  }
  const storage = new AlarmStorage();
  const store = new IdempotencyStore({ storage });
  const accepted = createLifecycleRecord({ jobId: "alarm-job-0001", now: Date.now() - 360000 });
  const created = await store.fetch(new Request("https://do.internal/job-create", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "job_create", key: "job-store", record: accepted })
  }));
  assert.equal(created.status, 201);
  assert.ok(storage.alarmAt > Date.now());

  const staleRunning = {
    ...createLifecycleRecord({ jobId: "alarm-job-0002", now: Date.now() - 300000 }),
    state: "running",
    started_at: Date.now() - 300000,
    updated_at: Date.now() - 300000
  };
  storage.values.set("synora:job:v1:alarm-job-0002", staleRunning);
  await store.alarm();
  const recovered = await readPersistedJob(storage, "alarm-job-0002");
  assert.equal(recovered.state, "waiting");
  assert.equal(recovered.recovery_status, "outcome_unknown");
  assert.equal(storage.alarmAt, null);
  const interruptedBeforeDispatch = await readPersistedJob(storage, "alarm-job-0001");
  assert.equal(interruptedBeforeDispatch.state, "failed");
  assert.equal(interruptedBeforeDispatch.error_code, "JOB_INTERRUPTED_BEFORE_DISPATCH");
  const lateTask = await transitionPersistedJob(storage, "alarm-job-0002", "waiting", { taskId: "task-late-001" });
  assert.equal(lateTask.task_id, "task-late-001");
  assert.equal(lateTask.recovery_status, "tracked");
});

test("Durable Object keeps an alarm scheduled while a running job is still fresh", async () => {
  const { IdempotencyStore } = await import("../src/worker.js");
  class AlarmStorage extends MemoryStorage {
    constructor() { super(); this.alarmAt = null; }
    async getAlarm() { return this.alarmAt; }
    async setAlarm(timestamp) { this.alarmAt = timestamp; }
    async deleteAlarm() { this.alarmAt = null; }
  }
  const storage = new AlarmStorage();
  const store = new IdempotencyStore({ storage });
  const now = Date.now();
  storage.values.set("synora:job:v1:alarm-job-0003", {
    ...createLifecycleRecord({ jobId: "alarm-job-0003", now }),
    state: "running", started_at: now, updated_at: now
  });
  await store.alarm();
  assert.equal((await readPersistedJob(storage, "alarm-job-0003")).state, "running");
  assert.ok(storage.alarmAt > Date.now());
});

test("Durable Object Alarm reconciles tracked Manus jobs using task.detail without replaying task creation", async () => {
  const { IdempotencyStore } = await import("../src/worker.js");
  class AlarmStorage extends MemoryStorage {
    constructor() { super(); this.alarmAt = null; }
    async getAlarm() { return this.alarmAt; }
    async setAlarm(timestamp) { this.alarmAt = timestamp; }
    async deleteAlarm() { this.alarmAt = null; }
  }
  const storage = new AlarmStorage();
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    calls.push(parsed.pathname + parsed.search);
    const taskId = parsed.searchParams.get("task_id");
    if (parsed.pathname === "/v2/task.listMessages") {
      return new Response(JSON.stringify({
        ok: true,
        messages: [{
          id: "assistant-final-001",
          assistant_message: {
            delivery_kind: "final",
            content: { text: "SYNORA task completed successfully." },
            attachments: [{ filename: "result.zip", type: "file", content_type: "application/zip", path: "/result.zip" }]
          }
        }],
        has_more: false
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({
      ok: true,
      task: {
        id: taskId,
        status: "stopped",
        has_running_background_jobs: taskId === "task-background-001"
      }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const store = new IdempotencyStore({ storage }, { MANUS_API_KEY: "test-key" });
    for (const [jobId, taskId] of [
      ["alarm-manus-done-001", "task-done-001"],
      ["alarm-manus-bg-001", "task-background-001"]
    ]) {
      const record = {
        ...createLifecycleRecord({ jobId, now: Date.now() - 60000 }),
        state: "waiting",
        task_id: taskId,
        recovery_status: "tracked"
      };
      storage.values.set("synora:job:v1:" + jobId, record);
    }
    await store.alarm();
    const completed = await readPersistedJob(storage, "alarm-manus-done-001");
    const background = await readPersistedJob(storage, "alarm-manus-bg-001");
    assert.equal(completed.state, "succeeded");
    assert.equal(completed.provider_status, "stopped");
    assert.equal(completed.result.answer, "SYNORA task completed successfully.");
    assert.deepEqual(completed.result.attachments, [{
      filename: "result.zip", type: "file", content_type: "application/zip", path: "/result.zip"
    }]);
    assert.equal(completed.result.delivery_kind, "final");
    assert.equal(background.state, "waiting");
    assert.equal(background.provider_status, "stopped");
    assert.ok(background.next_poll_at > Date.now());
    assert.ok(storage.alarmAt > Date.now());
    assert.equal(calls.length, 3);
    assert.equal(calls.filter(path => path.startsWith("/v2/task.detail?")).length, 2);
    assert.equal(calls.filter(path => path.startsWith("/v2/task.listMessages?")).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

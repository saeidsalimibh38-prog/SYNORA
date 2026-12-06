import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

class MemoryStorage {
  constructor() { this.data = new Map(); }
  async get(key) { return this.data.get(key); }
  async put(key, value) { this.data.set(key, value); }
  async delete(key) { this.data.delete(key); }
  async list({ prefix = "", limit = Infinity, startAfter } = {}) {
    const entries = [...this.data.entries()]
      .filter(([key]) => key.startsWith(prefix) && (!startAfter || key > startAfter))
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, limit);
    return new Map(entries);
  }
  async transaction(callback) { return callback(this); }
}

const post = (hub, path, body) => hub.fetch(new Request("https://hub-state" + path, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body)
}));

test("agent completion remains recoverable until final quality verification", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await post(hub, "/intake", {
    updateId: 72001, chatId: "-1001", ownerId: "42", text: "Build a project",
    plan: { execution: { workflow: { steps: [
      { id: "execute", order: 1, status: "running" },
      { id: "verify", order: 2, status: "planned" },
      { id: "deliver", order: 3, status: "planned" }
    ] } } }
  });
  const job = (await intake.json()).job;
  await post(hub, "/jobs/" + job.id + "/dispatch", { taskId: "manus-verifying-72001" });

  const completed = await post(hub, "/jobs/" + job.id + "/completion", {
    eventId: "event-verifying-72001", message: "Output ready", attachments: []
  });
  const inFlight = (await completed.json()).job;
  assert.equal(inFlight.state, "verifying");
  assert.equal(inFlight.finishedAt, null);
  assert.ok(inFlight.agentCompletedAt);

  const verified = await post(hub, "/jobs/" + job.id + "/verification", {
    status: "passed", checkedAt: Date.now(), checks: { resultPresent: true },
    warnings: [], expectedArtifacts: false, receivedArtifacts: 0, validatedArtifacts: 0
  });
  const finalJob = (await verified.json()).job;
  assert.equal(finalJob.state, "completed");
  assert.ok(finalJob.finishedAt);
});

test("stale recovery includes verifying jobs and can claim them", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const now = Date.now();
  storage.data.set("job:55555555-5555-4555-8555-555555555555", {
    id: "55555555-5555-4555-8555-555555555555", chatId: "-1001", ownerId: "42", taskId: "manus-stale-task",
    state: "verifying", lastProgressAt: now - 10 * 60 * 1000, updatedAt: now - 10 * 60 * 1000
  });

  const stale = await hub.fetch(new Request("https://hub-state/jobs/stale?chatId=-1001&ownerId=42"));
  const body = await stale.json();
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].id, "55555555-5555-4555-8555-555555555555");

  const claim = await post(hub, "/jobs/55555555-5555-4555-8555-555555555555/recovery", { action: "claim" });
  const result = await claim.json();
  assert.equal(result.acquired, true);
  assert.equal(result.job.recoveryAttempts, 1);
});

test("released webhook events can be claimed again after transient processing failure", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const claim = () => post(hub, "/events/retryable-event/release", {});
  const first = await post(hub, "/events/retryable-event/claim", {});
  assert.equal((await first.json()).acquired, true);
  await claim();
  const retry = await post(hub, "/events/retryable-event/claim", {});
  assert.equal((await retry.json()).acquired, true);
});

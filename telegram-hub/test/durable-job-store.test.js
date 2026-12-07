import test from "node:test";
import assert from "node:assert/strict";
import { HubJobStoreDurableObject } from "../src/core/durable-job-store.js";
import { createDurableJobStore } from "../src/core/durable-job-store-client.js";

function fakeDurableState() {
  const values = new Map();
  let tail = Promise.resolve();
  const storage = {
    async get(key) { return values.has(key) ? structuredClone(values.get(key)) : undefined; },
    async put(key, value) { values.set(key, structuredClone(value)); },
    async list({ prefix = "", limit = 1000 } = {}) { return new Map([...values.entries()].filter(([key]) => key.startsWith(prefix)).slice(0, limit).map(([key, value]) => [key, structuredClone(value)])); },
    async transaction(callback) {
      let release;
      const previous = tail;
      tail = new Promise(resolve => { release = resolve; });
      await previous;
      const tx = {
        async get(key) { return values.has(key) ? structuredClone(values.get(key)) : undefined; },
        async put(key, value) { values.set(key, structuredClone(value)); },
        async list({ prefix = "", limit = 1000 } = {}) { return new Map([...values.entries()].filter(([key]) => key.startsWith(prefix)).slice(0, limit).map(([key, value]) => [key, structuredClone(value)])); }
      };
      try { return await callback(tx); }
      finally { release(); }
    }
  };
  return { storage };
}

function fixture() {
  const state = fakeDurableState();
  const object = new HubJobStoreDurableObject(state);
  const namespace = {
    idFromName(name) { return name; },
    get(name) { assert.equal(name, "synora-hub-owner:owner-1"); return object; }
  };
  return { object, store: createDurableJobStore(namespace, "owner-1") };
}

function job(id, idempotencyKey = "same-key") {
  return {
    id, schemaVersion: 1, status: "queued", createdAt: 1, updatedAt: 1,
    request: { text: "Build", idempotencyKey }, plan: { intent: "build", route: "manus", provider: "manus" },
    agentId: "manus", externalTaskId: null, output: null, error: null
  };
}

test("Durable Object store atomically creates one job for concurrent duplicate requests", async () => {
  const { store } = fixture();
  const [a, b] = await Promise.all([store.createOrGet(job("a")), store.createOrGet(job("b"))]);
  assert.equal([a, b].filter(x => !x.duplicate).length, 1);
  assert.equal(a.job.id, b.job.id);
});

test("Durable Object store atomically claims execution only once", async () => {
  const { store } = fixture();
  await store.createOrGet(job("run-once", null));
  const results = await Promise.all([store.claimRun("run-once"), store.claimRun("run-once")]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal((await store.get("run-once")).status, "running");
});

test("Durable Object store atomically commits one callback and terminal job state", async () => {
  const { store } = fixture();
  await store.createOrGet(job("callback", null));
  await store.claimRun("callback");
  await store.update("callback", { status: "waiting_agent", externalTaskId: "manus-1", updatedAt: 2 });
  const patch = { status: "succeeded", output: { text: "done", artifacts: [] }, error: null, updatedAt: 3 };
  const results = await Promise.all([
    store.completeOnce("callback", "evt-1", patch),
    store.completeOnce("callback", "evt-2", patch)
  ]);
  assert.equal(results.filter(x => !x.duplicate).length, 1);
  assert.equal(results.filter(x => x.duplicate).length, 1);
  assert.equal((await store.get("callback")).status, "succeeded");
  assert.equal((await store.completeOnce("callback", "evt-1", patch)).duplicate, true);
});

test("Durable Object store prevents illegal state transitions and immutable-field changes", async () => {
  const { store } = fixture();
  await store.createOrGet(job("guard", null));
  await assert.rejects(() => store.update("guard", { status: "succeeded" }), /HUB_JOB_STATE_TRANSITION_INVALID/);
  await assert.rejects(() => store.update("guard", { request: { text: "tampered" } }), /HUB_JOB_PATCH_FIELD_FORBIDDEN/);
});

test("Durable Object adapter requires an authenticated owner scope", () => {
  assert.throws(() => createDurableJobStore({}, ""), /HUB_OWNER_ID_REQUIRED/);
});

test("Durable Object store lists only bounded waiting-agent jobs", async () => {
  const { store } = fixture();
  await store.createOrGet(job("wait-1", null));
  await store.createOrGet(job("wait-2", null));
  await store.createOrGet(job("queued", null));
  await store.claimRun("wait-1");
  await store.update("wait-1", { status: "waiting_agent", externalTaskId: "m-1", updatedAt: 10 });
  await store.claimRun("wait-2");
  await store.update("wait-2", { status: "waiting_agent", externalTaskId: "m-2", updatedAt: 20 });
  const rows = await store.listWaiting({ limit: 1 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "waiting_agent");
  assert.equal(rows[0].id, "wait-1");
});

test("Durable Object store atomically claims and finalizes one Telegram delivery", async () => {
  const { store } = fixture();
  await store.createOrGet(job("delivery", null));
  await store.claimRun("delivery");
  await store.update("delivery", { status: "waiting_agent", externalTaskId: "m-delivery", updatedAt: 2 });
  await store.completeOnce("delivery", "completed-event", {
    status: "succeeded", output: { text: "done", artifacts: [] }, error: null, updatedAt: 3
  });
  const [first, second] = await Promise.all([
    store.claimDelivery("delivery", "telegram:hub-job:delivery"),
    store.claimDelivery("delivery", "telegram:hub-job:delivery")
  ]);
  assert.equal([first, second].filter(item => item.acquired).length, 1);
  const claim = first.acquired ? first : second;
  assert.equal(claim.job.delivery.status, "sending");
  await store.finishDelivery("delivery", "telegram:hub-job:delivery", {
    status: "delivered", updatedAt: 4, deliveredFiles: ["app.zip"]
  });
  const repeated = await store.claimDelivery("delivery", "telegram:hub-job:delivery");
  assert.equal(repeated.acquired, false);
  assert.equal((await store.get("delivery")).delivery.status, "delivered");
});

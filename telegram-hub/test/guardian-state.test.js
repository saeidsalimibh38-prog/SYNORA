import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

class MemoryStorage {
  constructor() { this.data = new Map(); }
  async get(key) { return this.data.get(key); }
  async put(key, value) { this.data.set(key, value); }
  async delete(key) { return this.data.delete(key); }
  async list({ prefix = "" } = {}) { return new Map([...this.data.entries()].filter(([key]) => key.startsWith(prefix))); }
  async transaction(callback) { return callback(this); }
}

test("Guardian report is persisted and can be retrieved from the existing HubState", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const report = {
    checkedAt: 1796558400000,
    status: "healthy",
    checks: {
      github: { status: "ok" },
      workspace: { status: "ok", projectCount: 2 },
      workflows: { status: "ok", totalCount: 5 }
    },
    errors: [],
    durationMs: 21
  };
  const write = await hub.fetch(new Request("https://hub-state/guardian", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report)
  }));
  assert.equal(write.status, 200);
  assert.equal((await write.json()).stored, true);
  const read = await hub.fetch(new Request("https://hub-state/guardian"));
  const body = await read.json();
  assert.equal(body.report.status, "healthy");
  assert.equal(body.report.checks.workspace.projectCount, 2);
});

test("Guardian rejects malformed reports", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const response = await hub.fetch(new Request("https://hub-state/guardian", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "healthy" })
  }));
  assert.equal(response.status, 400);
});


test("Guardian monitoring notifies only on degraded/recovered status transitions", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const send = async report => hub.fetch(new Request("https://hub-state/guardian/monitor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(report)
  }));
  const healthy = { checkedAt: 1796558400000, status: "healthy", checks: { github: { status: "ok" } }, errors: [], durationMs: 10 };
  const degraded = { ...healthy, checkedAt: 1796558460000, status: "degraded", errors: ["WORKFLOW_FAILURES_1"] };
  const recovered = { ...healthy, checkedAt: 1796558520000 };

  const firstHealthy = await (await send(healthy)).json();
  assert.equal(firstHealthy.notification, null);
  const firstFailure = await (await send(degraded)).json();
  assert.equal(firstFailure.notification, "degraded");
  const repeatedFailure = await (await send({ ...degraded, checkedAt: 1796558470000 })).json();
  assert.equal(repeatedFailure.notification, null);
  const recovery = await (await send(recovered)).json();
  assert.equal(recovery.notification, "recovered");
  const repeatedHealthy = await (await send({ ...healthy, checkedAt: 1796558580000 })).json();
  assert.equal(repeatedHealthy.notification, null);
  const latest = await (await hub.fetch(new Request("https://hub-state/guardian"))).json();
  assert.equal(latest.report.status, "healthy");
});


test("Guardian automatic run records are persisted", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const send = record => hub.fetch(new Request("https://hub-state/guardian/auto-run", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(record)
  }));
  assert.equal((await send({ attemptedAt: 1796558400000, status: "running" })).status, 200);
  assert.equal((await send({ attemptedAt: 1796558460000, status: "completed", reportStatus: "degraded",
    notification: "degraded", deliveryStatus: "sent" })).status, 200);
  const latest = await (await hub.fetch(new Request("https://hub-state/guardian/auto-run"))).json();
  assert.equal(latest.latest.status, "completed");
  assert.equal(latest.latest.deliveryStatus, "sent");
  assert.equal(latest.latest.notification, "degraded");
  assert.equal(latest.history.length, 2);
});

test("Guardian automatic run rejects invalid records", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const response = await hub.fetch(new Request("https://hub-state/guardian/auto-run", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "unknown" })
  }));
  assert.equal(response.status, 400);
});

test("Guardian automatic monitoring defaults to enabled and can be toggled", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const read = () => hub.fetch(new Request("https://hub-state/guardian/auto-control"));
  const write = enabled => hub.fetch(new Request("https://hub-state/guardian/auto-control", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled })
  }));
  assert.equal((await (await read()).json()).control.enabled, true);
  assert.equal((await write(false)).status, 200);
  assert.equal((await (await read()).json()).control.enabled, false);
  assert.equal((await write(true)).status, 200);
  assert.equal((await (await read()).json()).control.enabled, true);
});

test("Guardian automatic monitoring rejects non-boolean toggle values", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const response = await hub.fetch(new Request("https://hub-state/guardian/auto-control", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: "off" })
  }));
  assert.equal(response.status, 400);
});

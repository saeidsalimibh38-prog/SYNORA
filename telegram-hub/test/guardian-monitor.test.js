import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

class MemoryStorage {
  constructor() { this.data = new Map(); }
  async get(key) { return this.data.get(key); }
  async put(key, value) { this.data.set(key, value); }
  async delete(key) { this.data.delete(key); }
  async list({ prefix = "" } = {}) {
    return new Map([...this.data.entries()].filter(([key]) => key.startsWith(prefix)));
  }
  async transaction(callback) { return callback(this); }
}

const report = (status, checkedAt) => ({
  status, checkedAt,
  checks: {
    github: { status: status === "healthy" ? "ok" : "error" },
    workspace: { status: "ok", projectCount: 1 },
    workflows: { status: "ok", totalCount: 1 }
  },
  errors: status === "healthy" ? [] : ["GITHUB_HTTP_503"],
  durationMs: 25
});

async function monitor(hub, value) {
  const response = await hub.fetch(new Request("https://hub-state/guardian/monitor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value)
  }));
  return { status: response.status, body: await response.json() };
}

test("Guardian emits one degraded alert per transition and one recovery alert", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });

  const firstHealthy = await monitor(hub, report("healthy", 1000));
  assert.equal(firstHealthy.status, 200);
  assert.equal(firstHealthy.body.notification, null);

  const firstDegraded = await monitor(hub, report("degraded", 2000));
  assert.equal(firstDegraded.status, 200);
  assert.equal(firstDegraded.body.notification, "degraded");

  const repeatedDegraded = await monitor(hub, report("degraded", 3000));
  assert.equal(repeatedDegraded.body.notification, null);

  const recovered = await monitor(hub, report("healthy", 4000));
  assert.equal(recovered.body.notification, "recovered");

  const repeatedHealthy = await monitor(hub, report("healthy", 5000));
  assert.equal(repeatedHealthy.body.notification, null);

  const latest = await hub.fetch(new Request("https://hub-state/guardian"));
  const saved = await latest.json();
  assert.equal(saved.report.status, "healthy");
  assert.equal(saved.report.checkedAt, 5000);
});

test("Guardian monitor rejects malformed reports without changing transition state", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });

  const invalid = await hub.fetch(new Request("https://hub-state/guardian/monitor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "degraded", checkedAt: "not-a-time", checks: {} })
  }));
  assert.equal(invalid.status, 400);

  const healthy = await monitor(hub, report("healthy", 6000));
  assert.equal(healthy.status, 200);
  assert.equal(healthy.body.notification, null);
});

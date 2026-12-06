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

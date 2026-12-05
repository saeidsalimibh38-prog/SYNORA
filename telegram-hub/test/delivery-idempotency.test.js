import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

class MemoryStorage {
  constructor() { this.data = new Map(); }
  async get(key) { return this.data.get(key); }
  async put(key, value) { this.data.set(key, value); }
  async delete(key) { this.data.delete(key); }
  async list({ prefix = "" } = {}) { return new Map([...this.data.entries()].filter(([key]) => key.startsWith(prefix))); }
  async transaction(callback) { return callback(this); }
}

test("Telegram delivery claim is durable and acquired only once", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const claim = () => hub.fetch(new Request("https://hub-state/deliveries/manus%3Atask-1%3Amessage/claim", { method: "POST" }));
  const first = await (await claim()).json();
  const second = await (await claim()).json();
  assert.equal(first.acquired, true);
  assert.equal(first.state, "sending");
  assert.equal(second.acquired, false);
  assert.equal(second.state, "sending");
});

test("completed Telegram delivery cannot be claimed again", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const base = "https://hub-state/deliveries/manus%3Atask-2%3Afile%3A0/";
  await hub.fetch(new Request(base + "claim", { method: "POST" }));
  const done = await (await hub.fetch(new Request(base + "done", { method: "POST" }))).json();
  const retry = await (await hub.fetch(new Request(base + "claim", { method: "POST" }))).json();
  assert.equal(done.state, "done");
  assert.equal(retry.acquired, false);
  assert.equal(retry.state, "done");
});

test("uncertain Telegram delivery is permanently held for manual review", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const base = "https://hub-state/deliveries/manus%3Atask-3%3Amessage/";
  await hub.fetch(new Request(base + "claim", { method: "POST" }));
  const reviewed = await hub.fetch(new Request(base + "review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ detail: "network timeout after send" })
  }));
  assert.equal((await reviewed.json()).state, "review");
  const retry = await (await hub.fetch(new Request(base + "claim", { method: "POST" }))).json();
  assert.equal(retry.acquired, false);
  assert.equal(retry.state, "review");
});

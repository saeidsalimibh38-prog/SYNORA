import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

class MemoryStorage {
  constructor() { this.data = new Map(); }
  async get(key) { return this.data.get(key); }
  async put(key, value) { this.data.set(key, value); }
  async transaction(callback) {
    // A single-threaded transaction mock is sufficient for these contract tests.
    return callback(this);
  }
}

test("intake creates one durable job for a Telegram update", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const input = {
    updateId: 12345,
    chatId: -100123,
    ownerId: 777,
    text: "Build a small calculator app"
  };

  const first = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input)
  }));
  const firstBody = await first.json();

  assert.equal(first.status, 200);
  assert.equal(firstBody.ok, true);
  assert.equal(firstBody.duplicate, false);
  assert.equal(firstBody.job.state, "received");
  assert.equal(firstBody.job.text, input.text);

  const second = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input)
  }));
  const secondBody = await second.json();

  assert.equal(second.status, 200);
  assert.equal(secondBody.duplicate, true);
  assert.equal(secondBody.job.id, firstBody.job.id);
  assert.equal([...storage.data.keys()].filter(key => key.startsWith("job:")).length, 1);
});

test("job can be retrieved by its ID", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const created = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 7, chatId: -1001, ownerId: 42, text: "Summarize a document" })
  }));
  const job = (await created.json()).job;

  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.job.id, job.id);
  assert.equal(body.job.state, "received");
});

test("invalid intake is rejected without creating a job", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const response = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: "bad", chatId: -1001, ownerId: 42, text: "hello" })
  }));

  assert.equal(response.status, 400);
  assert.equal([...storage.data.keys()].filter(key => key.startsWith("job:")).length, 0);
});

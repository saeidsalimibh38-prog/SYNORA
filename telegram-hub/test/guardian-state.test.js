import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

function makeState() {
  const values = new Map();
  const storage = {
    get: async key => values.get(key),
    put: async (key, value) => values.set(key, value)
  };
  return new HubState({ storage });
}

test("guardian settings are owner-scoped and disabled by default", async () => {
  const state = makeState();
  const initial = await state.fetch(new Request("https://hub-state/guardian?chatId=-1&ownerId=2"));
  const data = await initial.json();
  assert.equal(data.ok, true);
  assert.equal(data.settings.enabled, false);

  const saved = await state.fetch(new Request("https://hub-state/guardian", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "settings", chatId: "-1", ownerId: "2", enabled: true })
  }));
  assert.equal((await saved.json()).settings.enabled, true);

  const otherOwner = await state.fetch(new Request("https://hub-state/guardian?chatId=-1&ownerId=3"));
  assert.equal((await otherOwner.json()).settings.enabled, false);
});

test("guardian snapshots persist independently from settings", async () => {
  const state = makeState();
  const saved = await state.fetch(new Request("https://hub-state/guardian", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "snapshot", chatId: "-1", ownerId: "2",
      snapshot: { checkedAt: 1234, issues: { "9": { state: "open" } }, runs: { "7": { status: "completed" } } }
    })
  }));
  assert.equal((await saved.json()).saved, true);
  const read = await state.fetch(new Request("https://hub-state/guardian?chatId=-1&ownerId=2"));
  const data = await read.json();
  assert.equal(data.snapshot.checkedAt, 1234);
  assert.equal(data.snapshot.issues["9"].state, "open");
  assert.equal(data.snapshot.runs["7"].status, "completed");
});

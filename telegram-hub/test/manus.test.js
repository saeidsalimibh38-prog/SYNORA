import test from "node:test";
import assert from "node:assert/strict";
import { createManusTask, getManusTaskMessages, sendManusTaskMessage } from "../src/manus.js";

test("Manus adapter rejects calls when its server secret is absent", async () => {
  await assert.rejects(
    () => createManusTask({}, { text: "Build a calculator" }),
    error => error.code === "MANUS_NOT_CONFIGURED"
  );
});

test("Manus task creation uses the private v2 API contract", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({ ok: true, task_id: "task_test_123" }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    const result = await createManusTask(
      { MANUS_API_KEY: "test-secret" },
      { text: "Build a small calculator", title: "Calculator" }
    );
    assert.equal(result.task_id, "task_test_123");
    assert.equal(captured.url, "https://api.manus.ai/v2/task.create");
    assert.equal(captured.options.headers["x-manus-api-key"], "test-secret");
    assert.deepEqual(JSON.parse(captured.options.body), {
      message: { content: "Build a small calculator" },
      title: "Calculator",
      share_visibility: "private"
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus message polling and follow-up use task-scoped endpoints", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ ok: true, data: [] }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  try {
    await getManusTaskMessages({ MANUS_API_KEY: "test-secret" }, "task_123", { limit: 20, verbose: true, startEventId: "event_abc" });
    await sendManusTaskMessage({ MANUS_API_KEY: "test-secret" }, "task_123", "Please continue");
    assert.match(calls[0].url, /task\.listMessages\?/);
    assert.match(calls[0].url, /task_id=task_123/);
    assert.match(calls[0].url, /verbose=true/);
    assert.match(calls[0].url, /start_event_id=event_abc/);
    assert.equal(calls[1].url, "https://api.manus.ai/v2/task.sendMessage");
    assert.deepEqual(JSON.parse(calls[1].options.body), {
      task_id: "task_123",
      message: { content: "Please continue" }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Manus task listing requests the newest stopped tasks without creating a task", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options = {}) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      ok: true,
      data: [{ id: "task_newest_123", status: "stopped", title: "Latest output" }],
      has_more: false
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const { getManusTasks } = await import("../src/manus.js");
    const result = await getManusTasks({ MANUS_API_KEY: "test-secret" }, {
      limit: 50, order: "desc", sort: "last_activity", status: ["stopped"]
    });
    assert.equal(result.data[0].id, "task_newest_123");
    assert.match(captured.url, /^https:\/\/api\.manus\.ai\/v2\/task\.list\?/);
    assert.match(captured.url, /sort=last_activity/);
    assert.match(captured.url, /status=stopped/);
    assert.equal(captured.options.method, undefined);
    assert.equal(captured.options.headers["x-manus-api-key"], "test-secret");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

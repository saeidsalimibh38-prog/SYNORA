import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleOrchestrator } from "../src/orchestrator.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

class MemoryKV {
  constructor() {
    this.values = new Map();
  }
  async get(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }
  async put(key, value) {
    this.values.set(key, String(value));
  }
  async delete(key) {
    this.values.delete(key);
  }
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("orchestrator delegates to Manus and returns the model-reviewed answer", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const taskId = "A".repeat(22);
  const env = {
    OPENAI_API_KEY: "test-openai-key",
    MANUS_API_KEY: "test-manus-key",
    SYNORA_HISTORY: new MemoryKV()
  };

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: target, method: init.method || "GET", body });

    if (target === "https://api.openai.com/v1/responses") {
      if (!body.previous_response_id) {
        return jsonResponse({
          id: "resp_initial",
          output: [{
            type: "function_call",
            name: "manus_create_task",
            call_id: "call_create_1",
            arguments: JSON.stringify({
              title: "Test research",
              message: "Collect a short factual summary for the test."
            })
          }]
        });
      }

      assert.equal(body.previous_response_id, "resp_initial");
      assert.equal(body.input[0].type, "function_call_output");
      assert.equal(body.input[0].call_id, "call_create_1");
      assert.match(body.input[0].output, /Manus test result/);

      return jsonResponse({
        id: "resp_final",
        output_text: "Final answer reviewed by the coordinator.",
        output: [{
          type: "message",
          content: [{
            type: "output_text",
            text: "Final answer reviewed by the coordinator."
          }]
        }]
      });
    }

    if (target === "https://api.manus.ai/v2/task.create") {
      assert.equal(body.share_visibility, "private");
      assert.equal(body.message.content, "Collect a short factual summary for the test.");
      return jsonResponse({ ok: true, task_id: taskId });
    }

    if (target.startsWith("https://api.manus.ai/v2/task.listMessages?")) {
      return jsonResponse({
        ok: true,
        messages: [{
          id: "manus_message_1",
          assistant_message: {
            content: "Manus test result: verified sample findings.",
            delivery_kind: "final"
          }
        }]
      });
    }

    throw new Error(`Unexpected mocked request: ${target}`);
  };

  try {
    const postRequest = new Request("https://synora.test/api/orchestrator/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Run the orchestrator integration test." })
    });
    const postResponse = await handleOrchestrator(
      postRequest,
      env,
      new URL(postRequest.url)
    );
    const started = await postResponse.json();

    assert.equal(postResponse.status, 202);
    assert.equal(started.ok, true);
    assert.equal(started.status, "waiting_for_manus");
    assert.deepEqual(started.task_ids, [taskId]);

    const getRequest = new Request(
      `https://synora.test/api/orchestrator/tasks/${started.orchestration_id}`
    );
    const getResponse = await handleOrchestrator(
      getRequest,
      env,
      new URL(getRequest.url)
    );
    const completed = await getResponse.json();

    assert.equal(getResponse.status, 200);
    assert.equal(completed.ok, true);
    assert.equal(completed.status, "completed");
    assert.equal(completed.answer, "Final answer reviewed by the coordinator.");
    assert.deepEqual(completed.task_ids, [taskId]);
    assert.equal(calls.filter(call => call.url === "https://api.openai.com/v1/responses").length, 2);
    assert.equal(calls.filter(call => call.url === "https://api.manus.ai/v2/task.create").length, 1);
    assert.equal(calls.filter(call => call.url.startsWith("https://api.manus.ai/v2/task.listMessages?")).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

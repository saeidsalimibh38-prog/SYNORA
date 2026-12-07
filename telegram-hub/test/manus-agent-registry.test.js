import test from "node:test";
import assert from "node:assert/strict";
import { createHubAgentRegistry } from "../src/core/agents.js";

test("Hub registry exposes the Manus agent only when its credential is configured", async () => {
  const unavailable = createHubAgentRegistry({});
  assert.equal(await unavailable.get("manus"), null);
  assert.deepEqual(unavailable.list(), []);

  const registry = createHubAgentRegistry({ MANUS_API_KEY: "test-key" }, {
    manus: {
      async createTask() { return { task_id: "fake-task-1" }; }
    }
  });
  const agent = await registry.get("manus");
  assert.equal(agent.id, "manus");
  assert.ok(agent.capabilities.includes("project.build"));
  assert.equal(registry.list()[0].available, true);
});

test("registered Manus agent satisfies the kernel asynchronous start contract", async () => {
  const registry = createHubAgentRegistry({ MANUS_API_KEY: "test-key" }, {
    manus: {
      async createTask(input) {
        assert.equal(input.text, "Create a demo");
        return { task_id: "fake-task-2" };
      }
    }
  });
  const agent = await registry.get("manus");
  const result = await agent.start({ request: { text: "Create a demo" } });
  assert.deepEqual(result, { status: "pending", externalTaskId: "fake-task-2" });
});

test("Hub registry exposes configured text providers through the synchronous agent contract", async () => {
  let call = null;
  const registry = createHubAgentRegistry({ GEMINI_API_KEY: "test-key" }, {
    generate: async (_env, provider, prompt) => {
      call = { provider, prompt };
      return { provider, model: "mock-model", text: "Hello from Gemini" };
    }
  });
  const agent = await registry.get("gemini");
  assert.equal(agent.id, "gemini");
  assert.ok(agent.capabilities.includes("text.generate"));
  const result = await agent.start({ request: { text: "Hello" } });
  assert.equal(call.provider, "gemini");
  assert.equal(call.prompt, "Hello");
  assert.equal(result.status, "completed");
  assert.equal(result.output.text, "Hello from Gemini");
});

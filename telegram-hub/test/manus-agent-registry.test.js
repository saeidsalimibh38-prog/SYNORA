import test from "node:test";
import assert from "node:assert/strict";
import { createHubAgentRegistry } from "../src/core/agents.js";

test("Hub registry exposes the Manus agent only when its credential is configured", async () => {
  const unavailable = createHubAgentRegistry({});
  assert.equal(await unavailable.get("manus"), null);
  assert.equal(unavailable.list()[0].available, false);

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

import test from "node:test";
import assert from "node:assert/strict";
import { createManusAgent, MANUS_AGENT_CAPABILITIES } from "../src/core/manus-agent.js";

test("Manus agent starts one asynchronous task and returns its external ID", async () => {
  const calls = [];
  const agent = createManusAgent({
    async createTask(input) { calls.push(input); return { task_id: "task-123" }; }
  });
  const result = await agent.start({
    request: { text: "Build a small app" },
    plan: { title: "Sample app" }
  });
  assert.deepEqual(result, { status: "pending", externalTaskId: "task-123" });
  assert.deepEqual(calls, [{ text: "Build a small app", title: "Sample app" }]);
});

test("Manus agent supports a follow-up on the same task without creating another", async () => {
  const sent = [];
  let creates = 0;
  const agent = createManusAgent({
    async createTask() { creates++; return { task_id: "task-1" }; },
    async sendMessage(id, text, fileId) { sent.push({ id, text, fileId }); }
  });
  const result = await agent.continueTask({
    externalTaskId: "task-1", text: "Add a README", fileId: "file-1"
  });
  assert.deepEqual(result, { status: "pending", externalTaskId: "task-1" });
  assert.equal(creates, 0);
  assert.deepEqual(sent, [{ id: "task-1", text: "Add a README", fileId: "file-1" }]);
});

test("Manus inspection normalizes a completed task and artifact metadata", async () => {
  const agent = createManusAgent({
    async getDetail() {
      return {
        task: {
          status: "completed",
          summary: "Build finished",
          output: { text: "Project is ready" },
          artifacts: [{ filename: "project.zip", mime_type: "application/zip", size_bytes: 2048, download_url: "https://files.example/project.zip" }]
        }
      };
    },
    async getMessages() { return { messages: [] }; }
  });
  const result = await agent.inspect("task-2");
  assert.equal(result.status, "completed");
  assert.equal(result.output.text, "Project is ready");
  assert.equal(result.output.summary, "Build finished");
  assert.equal(result.output.artifacts[0].name, "project.zip");
  assert.equal(result.output.artifacts[0].size, 2048);
});

test("Manus inspection keeps an active task pending", async () => {
  const agent = createManusAgent({
    async getDetail() { return { task_id: "task-3", status: "running" }; },
    async getMessages() { return { messages: [] }; }
  });
  assert.deepEqual(await agent.inspect("task-3"), {
    status: "pending", externalTaskId: "task-3", upstreamStatus: "pending"
  });
});

test("Manus adapter rejects missing IDs and malformed task creation results", async () => {
  const missingIdAgent = createManusAgent({ async createTask() { return { ok: true }; } });
  await assert.rejects(
    () => missingIdAgent.start({ request: { text: "Build" } }),
    error => error.code === "MANUS_ADAPTER_TASK_ID_MISSING"
  );
  const noIdAgent = createManusAgent();
  await assert.rejects(
    () => noIdAgent.continueTask({ text: "Continue" }),
    error => error.code === "MANUS_ADAPTER_TASK_ID_REQUIRED"
  );
});

test("Manus adapter publishes the task capabilities used by the core registry", () => {
  assert.ok(MANUS_AGENT_CAPABILITIES.includes("task.create") === false);
  assert.ok(MANUS_AGENT_CAPABILITIES.includes("task.continue"));
  assert.ok(MANUS_AGENT_CAPABILITIES.includes("task.track"));
});

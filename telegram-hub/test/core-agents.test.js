import test from "node:test";
import assert from "node:assert/strict";
import { createAgentGateway } from "../src/core/agents.js";

test("Agent Gateway exposes safe metadata for configured and planned agents", () => {
  const gateway = createAgentGateway({ MANUS_API_KEY: "test-secret", GEMINI_API_KEY: "test-secret" });
  const list = gateway.list();
  assert.deepEqual(list.map(item => item.id), ["manus", "gemini", "openrouter", "groq", "deepseek", "grok", "chatgpt", "claude"]);
  assert.equal(list.find(item => item.id === "manus").available, true);
  assert.equal(list.find(item => item.id === "deepseek").available, false);
  assert.equal(JSON.stringify(list).includes("test-secret"), false);
});

test("Gateway rejects unsupported text adapters without network calls", async () => {
  const gateway = createAgentGateway({});
  await assert.rejects(() => gateway.generateText("deepseek", "hello"), error => error.code === "AGENT_TEXT_ADAPTER_UNAVAILABLE");
});

test("Gateway rejects unavailable text and task providers without network calls", async () => {
  const gateway = createAgentGateway({});
  await assert.rejects(() => gateway.generateText("gemini", "hello"), error => error.code === "AGENT_NOT_AVAILABLE");
  await assert.rejects(() => gateway.createTask("gemini", { text: "hello" }), error => error.code === "AGENT_TASK_ADAPTER_UNAVAILABLE");
  await assert.rejects(() => gateway.createTask("manus", { text: "hello" }), error => error.code === "AGENT_NOT_AVAILABLE");
});

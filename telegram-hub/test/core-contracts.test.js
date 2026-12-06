import test from "node:test";
import assert from "node:assert/strict";
import { createCoreInput, validateCoreOutput } from "../src/core/contracts.js";
import { planRequest } from "../src/orchestrator.js";

const providers = [
  { id: "manus", available: true, capabilities: ["project.build", "media.generate", "task.track"] },
  { id: "gemini", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "openrouter", available: false, capabilities: ["text.generate"] }
];

test("Core input contract normalizes and freezes transport-neutral input", () => {
  const input = createCoreInput({
    text: "  یک برنامه بساز  ",
    selectedProvider: "AUTO",
    providers,
    context: { requestId: 42, channel: "telegram", projectId: "p-1" }
  });
  assert.equal(input.contractVersion, 1);
  assert.equal(input.text, "یک برنامه بساز");
  assert.equal(input.selectedProvider, "auto");
  assert.equal(input.context.requestId, "42");
  assert.equal(input.context.channel, "telegram");
  assert.equal(Object.isFrozen(input), true);
  assert.equal(Object.isFrozen(input.providers), true);
  assert.equal(Object.isFrozen(input.providers[0].capabilities), true);
});

test("Core input accepts planned but currently unavailable provider descriptors", () => {
  const input = createCoreInput({ text: "hello", providers: [{ id: "deepseek", available: false }] });
  assert.equal(input.providers[0].id, "deepseek");
  assert.equal(input.providers[0].available, false);
});

test("Core input contract rejects missing text and malformed provider descriptors", () => {
  assert.throws(() => createCoreInput({ text: " " }), /non-empty text/);
  assert.throws(() => createCoreInput({ text: "hello", providers: {} }), /must be an array/);
  assert.throws(() => createCoreInput({ text: "hello", providers: [{ id: "unknown" }] }), /unsupported id/);
});

test("Core output validator accepts the existing planner contract", () => {
  const input = createCoreInput({ text: "یک برنامه بساز", providers });
  const plan = planRequest(input);
  assert.equal(validateCoreOutput(plan), plan);
});

test("Core output validator rejects incomplete plans", () => {
  assert.throws(() => validateCoreOutput({ intent: "build" }), /route/);
});

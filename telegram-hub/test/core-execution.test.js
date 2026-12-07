import test from "node:test";
import assert from "node:assert/strict";
import { planCoreRequest, prepareCoreExecution } from "../src/core/index.js";

const providers = [
  { id: "manus", available: true, capabilities: ["project.build", "media.generate", "task.track"] },
  { id: "gemini", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "openrouter", available: true, capabilities: ["text.generate"] }
];

test("execution coordinator prepares the canonical Manus workflow", () => {
  const plan = planCoreRequest({ text: "یک اپلیکیشن اندروید بساز", providers });
  const prepared = prepareCoreExecution(plan);
  assert.equal(prepared.route, "manus");
  assert.equal(prepared.execution.workflow.route, "manus");
  assert.deepEqual(prepared.execution.workflow.steps.map(step => step.id),
    ["analyze", "prepare", "execute", "verify", "deliver"]);
  assert.equal(prepared.execution.workflow.steps[2].executor, "manus");
});

test("execution coordinator preserves the GitHub human-approval gate", () => {
  const plan = planCoreRequest({ text: "در مخزن بررسی کن", explicitBridge: true, providers });
  const prepared = prepareCoreExecution(plan);
  assert.equal(prepared.route, "github");
  assert.equal(prepared.execution.workflow.status, "waiting");
  assert.equal(prepared.execution.workflow.steps.find(step => step.id === "approval").status, "waiting");
});

test("execution coordinator rejects unsupported routes", () => {
  const plan = planCoreRequest({ text: "سلام", providers });
  assert.throws(() => prepareCoreExecution({ ...plan, route: "unknown" }), /unsupported execution route/);
});


test("Core execution embeds an agent-aware task DAG without dispatching providers", () => {
  const plan = planCoreRequest({ text: "یک اپلیکیشن اندروید بساز", providers });
  const prepared = prepareCoreExecution(plan, { request: "یک اپلیکیشن اندروید بساز", agents: providers });
  const coordinator = prepared.execution.coordinator;
  assert.equal(coordinator.mode, "planning_only");
  assert.deepEqual(coordinator.parallelGroups[1], ["architecture", "independent_review", "implement"]);
  assert.equal(coordinator.tasks.find(item => item.id === "architecture").executor, "gemini");
  assert.equal(coordinator.tasks.find(item => item.id === "independent_review").executor, "openrouter");
  assert.ok(coordinator.tasks.every(item => item.dispatchState === "not_dispatched"));
});

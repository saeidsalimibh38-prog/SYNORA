import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/core/coordinator.js";

const agents = [
  { id: "manus", available: true, capabilities: ["project.build", "media.generate"] },
  { id: "gemini", available: true, capabilities: ["text.generate"] },
  { id: "groq", available: true, capabilities: ["text.generate"] },
  { id: "openrouter", available: true, capabilities: ["text.generate"] },
  { id: "deepseek", available: false, capabilities: ["text.generate"] }
];

test("project build is decomposed into analysis, parallel reviews, implementation, verification and delivery", () => {
  const plan = createExecutionPlan({
    request: "Build a task management app",
    intent: "project.build",
    route: "manus",
    expectedOutputs: ["source_project"],
    agents
  });
  assert.equal(plan.mode, "planning_only");
  assert.equal(plan.taskCount, 6);
  assert.deepEqual(plan.parallelGroups, [
    ["analyze"],
    ["architecture", "independent_review", "implement"],
    ["verify"],
    ["deliver"]
  ]);
  assert.equal(plan.tasks.find(item => item.id === "architecture").executor, "gemini");
  assert.equal(plan.tasks.find(item => item.id === "independent_review").executor, "groq");
  assert.equal(plan.tasks.find(item => item.id === "implement").executor, "manus");
  assert.deepEqual(plan.tasks.find(item => item.id === "implement").dependencies, ["analyze"]);
  assert.ok(plan.parallelGroups[1].includes("implement"), "Manus implementation must not wait for advisory reviewers");
  assert.ok(plan.tasks.every(item => item.status === "planned" && item.dispatchState === "not_dispatched"));
});

test("GitHub execution plan inserts a human approval gate before implementation", () => {
  const plan = createExecutionPlan({
    request: "Build an app",
    intent: "project.build",
    route: "github",
    agents
  });
  assert.deepEqual(plan.parallelGroups[2], ["approval"]);
  assert.deepEqual(plan.tasks.find(item => item.id === "implement").dependencies,
    ["architecture", "independent_review", "approval"]);
  assert.equal(plan.tasks.find(item => item.id === "approval").executor, "human");
});

test("research plan delegates evidence gathering and keeps synthesis and verification in SYNORA", () => {
  const plan = createExecutionPlan({
    request: "Research current browser security practices",
    intent: "research",
    route: "gemini",
    agents
  });
  assert.equal(plan.tasks.find(item => item.id === "research").executor, "gemini");
  assert.equal(plan.tasks.find(item => item.id === "synthesize").executor, "synora");
  assert.deepEqual(plan.parallelGroups, [["analyze"], ["research"], ["synthesize"], ["verify"], ["deliver"]]);
});

test("media plan assigns generation to the media route and validates before delivery", () => {
  const plan = createExecutionPlan({
    request: "Generate a short video",
    intent: "media.create",
    route: "manus",
    expectedOutputs: ["video_file"],
    agents
  });
  assert.deepEqual(plan.tasks.map(item => item.id), ["analyze", "generate", "verify", "deliver"]);
  assert.equal(plan.tasks[1].executor, "manus");
  assert.deepEqual(plan.tasks[3].dependencies, ["verify"]);
});

test("unavailable agents are never selected and missing reviewers fall back to SYNORA", () => {
  const plan = createExecutionPlan({
    request: "Build an app",
    intent: "project.build",
    route: "manus",
    agents: [{ id: "deepseek", available: false, capabilities: ["text.generate"] }]
  });
  assert.equal(plan.tasks.find(item => item.id === "architecture").executor, "synora");
  assert.equal(plan.tasks.find(item => item.id === "independent_review").executor, "synora");
});

test("coordinator rejects empty requests, unsupported routes and invalid output contracts", () => {
  assert.throws(() => createExecutionPlan({ request: " " }), /non-empty request/);
  assert.throws(() => createExecutionPlan({ request: "Build", intent: "project.build", route: "unknown" }), /route/);
  assert.throws(() => createExecutionPlan({ request: "Build", expectedOutputs: "zip" }), /array/);
});


test("explicit technical knowledge requests schedule a different available reviewer", () => {
  const plan = createExecutionPlan({
    request: "یک بررسی فنی و مستقل درباره معماری SYNORA انجام بده",
    intent: "knowledge",
    route: "gemini",
    agents
  });
  assert.deepEqual(plan.parallelGroups, [
    ["analyze"], ["respond"], ["independent_review"], ["verify"], ["deliver"]
  ]);
  assert.equal(plan.tasks.find(item => item.id === "respond").executor, "gemini");
  assert.equal(plan.tasks.find(item => item.id === "independent_review").executor, "groq");
  assert.deepEqual(plan.tasks.find(item => item.id === "verify").dependencies, ["independent_review"]);
});

test("technical request without a second available provider keeps reviewer explicitly unavailable", () => {
  const plan = createExecutionPlan({
    request: "یک بررسی فنی و مستقل انجام بده",
    intent: "knowledge",
    route: "gemini",
    agents: [{ id: "gemini", available: true, capabilities: ["text.generate"] }]
  });
  assert.equal(plan.tasks.find(item => item.id === "independent_review").executor, "synora");
});


test("Groq is accepted as a text execution route and uses a different available reviewer", () => {
  const plan = createExecutionPlan({
    request: "تفاوت هوش مصنوعی مولد و عامل‌محور را با بررسی فنی و داوری مستقل توضیح بده",
    intent: "knowledge",
    route: "groq",
    agents
  });
  assert.equal(plan.route, "groq");
  assert.equal(plan.tasks.find(item => item.id === "respond").executor, "groq");
  assert.equal(plan.tasks.find(item => item.id === "independent_review").executor, "gemini");
  assert.deepEqual(plan.parallelGroups, [
    ["analyze"], ["respond"], ["independent_review"], ["verify"], ["deliver"]
  ]);
});


test("Manus implementation remains runnable when all optional reviewers are unavailable", () => {
  const plan = createExecutionPlan({ request: "Build an app", intent: "project.build", route: "manus", agents: [] });
  const implementation = plan.tasks.find(item => item.id === "implement");
  assert.deepEqual(implementation.dependencies, ["analyze"]);
  assert.deepEqual(plan.parallelGroups[1], ["architecture", "independent_review", "implement"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { dispatchReviewGroup, dispatchIndependentResponseReview } from "../src/core/dispatcher.js";

const coordinator = {
  parallelGroups: [["analyze"], ["architecture", "independent_review"]],
  tasks: [
    { id: "architecture", title: "Architecture", role: "architecture", executor: "gemini" },
    { id: "independent_review", title: "Independent review", role: "independent_review", executor: "openrouter" }
  ]
};

test("dispatcher runs independent reviewers concurrently and persists their outputs", async () => {
  const calls = [], updates = [];
  let active = 0, peak = 0;
  const gateway = { async generateText(provider) {
    calls.push(provider); active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    return { provider, text: provider + " review output" };
  }};
  const result = await dispatchReviewGroup({
    job: { id: "job-1", text: "Build an app" }, coordinator, gateway,
    updateTask: async (...args) => updates.push(args)
  });
  assert.deepEqual(calls.sort(), ["gemini", "openrouter"]);
  assert.equal(peak, 2);
  assert.equal(result.completed, 2);
  assert.match(result.brief, /gemini review output/);
  assert.equal(updates.filter(item => item[1] === "completed").length, 2);
});

test("dispatcher records unavailable or failed optional reviewers as skipped", async () => {
  const updates = [];
  const result = await dispatchReviewGroup({
    job: { id: "job-2", text: "Build an app" },
    coordinator: { parallelGroups: [["analyze"], ["architecture"]], tasks: [
      { id: "architecture", title: "Architecture", role: "architecture", executor: "gemini" }
    ] },
    gateway: { async generateText() { const error = new Error("provider unavailable"); error.code = "PROVIDER_OFFLINE"; throw error; } },
    updateTask: async (...args) => updates.push(args)
  });
  assert.equal(result.skipped, 1);
  assert.equal(result.brief, "");
  assert.equal(updates.at(-1)[1], "skipped");
});

test("dispatcher skips internal fallback tasks without calling an external provider", async () => {
  let called = false;
  const updates = [];
  const result = await dispatchReviewGroup({
    job: { id: "job-3", text: "Build an app" },
    coordinator: { parallelGroups: [["analyze"], ["architecture"]], tasks: [
      { id: "architecture", title: "Architecture", role: "architecture", executor: "synora" }
    ] },
    gateway: { async generateText() { called = true; return { text: "unexpected" }; } },
    updateTask: async (...args) => updates.push(args)
  });
  assert.equal(called, false);
  assert.equal(result.skipped, 1);
  assert.equal(updates[0][1], "skipped");
});


test("independent response review uses a provider different from the primary model", async () => {
  const calls = [], updates = [];
  const result = await dispatchIndependentResponseReview({
    job: { id: "job-review", text: "Review this architecture independently" },
    coordinator: { tasks: [{ id: "independent_review", executor: "openrouter" }] },
    primaryProvider: "gemini",
    response: "Primary answer",
    gateway: { async generateText(provider, prompt) {
      calls.push({ provider, prompt });
      return { provider, model: "review-model", text: "Concerns found: add source evidence." };
    }},
    updateTask: async (...args) => updates.push(args)
  });
  assert.equal(result.status, "completed");
  assert.equal(result.provider, "openrouter");
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /RESPONSE TO REVIEW/);
  assert.deepEqual(updates.map(item => item[1]), ["running", "completed"]);
});

test("independent response review is skipped when only the primary provider is available", async () => {
  let called = false;
  const updates = [];
  const result = await dispatchIndependentResponseReview({
    job: { id: "job-review-skip", text: "Review this" },
    coordinator: { tasks: [{ id: "independent_review", executor: "synora" }] },
    primaryProvider: "gemini",
    response: "Primary answer",
    gateway: { async generateText() { called = true; return { text: "should not run" }; } },
    updateTask: async (...args) => updates.push(args)
  });
  assert.equal(called, false);
  assert.equal(result.status, "skipped");
  assert.equal(updates[0][1], "skipped");
});

test("independent response review records provider failures as skipped", async () => {
  const updates = [];
  const result = await dispatchIndependentResponseReview({
    job: { id: "job-review-fail", text: "Review this" },
    coordinator: { tasks: [{ id: "independent_review", executor: "openrouter" }] },
    primaryProvider: "gemini",
    response: "Primary answer",
    gateway: { async generateText() { throw new Error("provider offline"); } },
    updateTask: async (...args) => updates.push(args)
  });
  assert.equal(result.status, "skipped");
  assert.equal(updates.at(-1)[1], "skipped");
  assert.match(result.detail, /بازبینی مستقل انجام نشد/);
});


test("parallel reviewer status writes are serialized to prevent lost coordinator dependencies", async () => {
  let activeWrites = 0, peakWrites = 0, activeAgents = 0, peakAgents = 0;
  const persisted = new Map();
  const result = await dispatchReviewGroup({
    job: { id: "job-race", text: "Build a ZIP archive" },
    coordinator,
    gateway: { async generateText(provider) {
      activeAgents++;
      peakAgents = Math.max(peakAgents, activeAgents);
      await new Promise(resolve => setTimeout(resolve, 8));
      activeAgents--;
      return { provider, text: provider + " output" };
    }},
    updateTask: async (taskId, status) => {
      activeWrites++;
      peakWrites = Math.max(peakWrites, activeWrites);
      await new Promise(resolve => setTimeout(resolve, 3));
      persisted.set(taskId, status);
      activeWrites--;
    }
  });
  assert.equal(result.completed, 2);
  assert.equal(peakAgents, 2, "independent provider work should remain parallel");
  assert.equal(peakWrites, 1, "Durable Object coordinator writes must be serialized");
  assert.equal(persisted.get("architecture"), "completed");
  assert.equal(persisted.get("independent_review"), "completed");
});


test("dispatcher ignores implementation tasks in the parallel advisory group", async () => {
  const calls = [], updates = [];
  const result = await dispatchReviewGroup({
    job: { id: "job-advisory", text: "Build an app" },
    coordinator: { parallelGroups: [["analyze"], ["architecture", "independent_review", "implement"]], tasks: [
      { id: "architecture", title: "Architecture", role: "architecture", executor: "synora" },
      { id: "independent_review", title: "Review", role: "independent_review", executor: "synora" },
      { id: "implement", title: "Implement", role: "implementation", executor: "manus" }
    ] },
    gateway: { async generateText(provider) { calls.push(provider); return { provider, text: "review" }; } },
    updateTask: async (...args) => updates.push(args)
  });
  assert.equal(result.skipped, 2);
  assert.deepEqual(calls, []);
  assert.ok(updates.every(update => update[0] !== "implement"));
});

test("coordinator bookkeeping failures do not abort optional reviewer dispatch", async () => {
  const result = await dispatchReviewGroup({
    job: { id: "job-ledger-failure", text: "Build an app" },
    coordinator: { parallelGroups: [["analyze"], ["architecture"]], tasks: [
      { id: "architecture", title: "Architecture", role: "architecture", executor: "gemini" }
    ] },
    gateway: { async generateText(provider) { return { provider, text: "Useful architecture notes" }; } },
    updateTask: async () => { throw new Error("coordinator unavailable"); }
  });
  assert.equal(result.completed, 1);
  assert.match(result.brief, /Useful architecture notes/);
});

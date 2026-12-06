import test from "node:test";
import assert from "node:assert/strict";
import { dispatchReviewGroup } from "../src/core/dispatcher.js";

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

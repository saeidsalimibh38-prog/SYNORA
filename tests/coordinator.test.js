import test from "node:test";
import assert from "node:assert/strict";
import {
  createExecutionPlan,
  createCoordinatedJob,
  advanceCoordinatedJob,
  describeCoordinatorDecision
} from "../src/core/coordinator.js";

test("defaults ordinary natural-language requests to Manus task creation", () => {
  const plan = createExecutionPlan({ text: "یک اپ مدیریت یادداشت برای اندروید بساز" });
  assert.equal(plan.decision, "ready");
  assert.equal(plan.operation, "task.create");
  assert.equal(plan.capability, "task.create");
  assert.equal(plan.provider_id, "manus");
  assert.equal(plan.execution, "not_started");
  assert.equal(plan.input_text, "یک اپ مدیریت یادداشت برای اندروید بساز");
});

test("respects an explicitly selected registered provider", () => {
  const plan = createExecutionPlan({ text: "Summarize this document", providerId: "gemini" });
  assert.equal(plan.decision, "ready");
  assert.equal(plan.provider_id, "gemini");
});

test("classifies common Persian image generation and editing requests without pretending a provider exists", () => {
  const generation = createExecutionPlan({ text: "یک تصویر از شهر آینده بساز" });
  const editing = createExecutionPlan({ text: "این عکس را ویرایش کن" });
  assert.equal(generation.operation, "image.generate");
  assert.equal(generation.decision, "unsupported_capability");
  assert.equal(editing.operation, "image.edit");
  assert.equal(editing.decision, "unsupported_capability");
  assert.equal(generation.execution, "not_started");
});

test("recognizes continuation only when a task id is present", () => {
  const plan = createExecutionPlan({ text: "لطفاً کار را ادامه بده", taskId: "task-123" });
  assert.equal(plan.operation, "task.continue");
  assert.equal(plan.decision, "ready");
  assert.equal(plan.task_id, "task-123");
});

test("does not silently replace unknown providers or unsupported capabilities", () => {
  const unknown = createExecutionPlan({ text: "Build an app", providerId: "unknown" });
  const unsupported = createExecutionPlan({ text: "Create an image", operation: "image.generate", providerId: "gemini" });
  assert.equal(unknown.decision, "unknown_provider");
  assert.equal(unknown.provider_id, "unknown");
  assert.equal(unsupported.decision, "unsupported_capability");
  assert.equal(describeCoordinatorDecision(unknown), "unknown_provider");
});

test("rejects empty or oversized input and reports unknown operations", () => {
  assert.throws(() => createExecutionPlan({ text: " " }), /non-empty/);
  assert.throws(() => createExecutionPlan({ text: "x".repeat(20001) }), /20000/);
  const unsupported = createExecutionPlan({ operation: "database.drop", text: "do it" });
  assert.equal(unsupported.decision, "unsupported_operation");
  assert.equal(unsupported.execution, "not_started");
});

test("creates a lifecycle job only from a ready plan and advances it immutably", () => {
  const plan = createExecutionPlan({ text: "یک اپ بساز", providerId: "manus" });
  const job = createCoordinatedJob(plan, { jobId: "synora-job-001", now: 100 });
  assert.equal(job.lifecycle.job_id, "synora-job-001");
  assert.equal(job.lifecycle.provider_id, "manus");
  assert.equal(job.lifecycle.state, "accepted");
  assert.equal(job.lifecycle.created_at, 100);
  const running = advanceCoordinatedJob(job, "running", { now: 110, progress: 20 });
  assert.equal(running.lifecycle.state, "running");
  assert.equal(running.lifecycle.progress, 20);
  assert.equal(job.lifecycle.state, "accepted");
  const done = advanceCoordinatedJob(running, "succeeded", { now: 120 });
  assert.equal(done.lifecycle.state, "succeeded");
  assert.equal(done.lifecycle.progress, 100);
  assert.throws(() => createCoordinatedJob({ decision: "unsupported_capability" }, { jobId: "bad" }), /ready/);
  assert.throws(() => advanceCoordinatedJob(done, "running", { now: 130 }), /Invalid job state transition/);
});

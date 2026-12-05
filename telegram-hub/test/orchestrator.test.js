import test from "node:test";
import assert from "node:assert/strict";
import { planRequest } from "../src/orchestrator.js";

const providers = [
  { id: "manus", available: true, capabilities: ["project.build", "code.execute", "files.create", "media.generate", "task.track"] },
  { id: "gemini", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "openrouter", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "deepseek", available: false, capabilities: [] },
  { id: "grok", available: false, capabilities: [] },
  { id: "chatgpt", available: false, capabilities: [] }
];

test("general questions use a configured text model instead of consuming agent tasks", () => {
  const plan = planRequest({ text: "این موضوع را برایم توضیح بده", providers });
  assert.equal(plan.intent, "knowledge");
  assert.equal(plan.route, "gemini");
  assert.equal(plan.complexity, "standard");
});

test("project and code creation are routed to the agent adapter", () => {
  const plan = planRequest({ text: "یک اپ اندروید بساز و فایل APK بده", providers });
  assert.equal(plan.intent, "project.build");
  assert.equal(plan.route, "manus");
  assert.ok(plan.steps.includes("validate_result"));
});

test("short Persian app requests are recognized as project builds", () => {
  const plan = planRequest({ text: "یه اپ موبایل میخوام", providers });
  assert.equal(plan.intent, "project.build");
  assert.equal(plan.route, "manus");
});

test("media generation is routed to the agent adapter", () => {
  const plan = planRequest({ text: "یک ویدئو کوتاه بساز", providers });
  assert.equal(plan.intent, "media.create");
  assert.equal(plan.route, "manus");
});

test("explicit GitHub bridge always takes precedence", () => {
  const plan = planRequest({ text: "یک اپ بساز", explicitBridge: true, selectedProvider: "gemini", providers });
  assert.equal(plan.route, "github");
  assert.ok(plan.steps.includes("require_explicit_approval"));
});

test("manual provider selection is honored only when available", () => {
  assert.equal(planRequest({ text: "سلام", selectedProvider: "openrouter", providers }).route, "openrouter");
  assert.throws(
    () => planRequest({ text: "سلام", selectedProvider: "deepseek", providers }),
    error => error.code === "SELECTED_PROVIDER_UNAVAILABLE"
  );
});

test("missing adapters route to the review inbox rather than pretending execution", () => {
  const plan = planRequest({ text: "یک گزارش خلاصه کن", providers: [] });
  assert.equal(plan.route, "github");
  assert.equal(plan.provider, "github-bridge");
});

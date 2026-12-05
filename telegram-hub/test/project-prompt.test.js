import test from "node:test";
import assert from "node:assert/strict";
import { buildManusProjectPrompt } from "../src/project-prompt.js";

test("project build requests become execution briefs with real artifact and verification requirements", () => {
  const prompt = buildManusProjectPrompt("یک اپ اندروید مدیریت هزینه بساز و سورس و APK بده", { intent: "project.build" });
  assert.match(prompt, /یک اپ اندروید مدیریت هزینه بساز/);
  assert.match(prompt, /actual project files/i);
  assert.match(prompt, /do not fabricate an APK/i);
  assert.match(prompt, /Run relevant available checks/i);
  assert.match(prompt, /Do not deploy, publish/i);
});

test("non-build tasks are passed through unchanged", () => {
  assert.equal(buildManusProjectPrompt("سلام", { intent: "conversation" }), "سلام");
  assert.equal(buildManusProjectPrompt("ادامه بده", { intent: "project.continue" }), "ادامه بده");
});

test("empty or oversized requests are rejected", () => {
  assert.throws(() => buildManusProjectPrompt("  ", { intent: "project.build" }), TypeError);
  assert.throws(() => buildManusProjectPrompt("x".repeat(12001), { intent: "project.build" }), RangeError);
});

import test from "node:test";
import assert from "node:assert/strict";
import { buildManusProjectPrompt, isProjectExecutionIntent } from "../src/project-prompt.js";

test("project build requests become execution briefs with real artifact and verification requirements", () => {
  const prompt = buildManusProjectPrompt("یک اپ اندروید مدیریت هزینه بساز و سورس و APK بده", { intent: "project.build" });
  assert.match(prompt, /یک اپ اندروید مدیریت هزینه بساز/);
  assert.match(prompt, /actual project files/i);
  assert.match(prompt, /do not fabricate an APK/i);
  assert.match(prompt, /Run relevant available checks/i);
  assert.match(prompt, /Do not deploy, publish/i);
});

test("non-project tasks are passed through unchanged", () => {
  assert.equal(buildManusProjectPrompt("سلام", { intent: "conversation" }), "سلام");
  assert.equal(isProjectExecutionIntent("conversation"), false);
});

test("project continuation preserves the existing project and runs the coordinated workflow", () => {
  const prompt = buildManusProjectPrompt("بخش ورود را به پروژه اضافه کن", { intent: "project.continue" });
  assert.equal(isProjectExecutionIntent("project.build"), true);
  assert.equal(isProjectExecutionIntent("project.start"), true);
  assert.equal(isProjectExecutionIntent("project.continue"), true);
  assert.match(prompt, /EXISTING PROJECT CONTINUATION/);
  assert.match(prompt, /do not restart it/i);
  assert.match(prompt, /incremental change/i);
  assert.match(prompt, /actual project files/i);
});

test("empty or oversized requests are rejected", () => {
  assert.throws(() => buildManusProjectPrompt("  ", { intent: "project.build" }), TypeError);
  assert.throws(() => buildManusProjectPrompt("x".repeat(12001), { intent: "project.build" }), RangeError);
});


test("linked GitHub project target is explicit without implying write access", () => {
  const prompt = buildManusProjectPrompt("ادامه پروژه", { intent: "project.continue" }, null, {
    githubRepo: "owner/repository",
    githubBranch: "feature/mobile-app",
    githubUrl: "https://github.com/owner/repository/tree/feature/mobile-app",
    githubDefaultBranch: "main",
    githubVerifiedAt: 1765000000000
  });
  assert.match(prompt, /LINKED GITHUB PROJECT TARGET/);
  assert.match(prompt, /owner\/repository/);
  assert.match(prompt, /feature\/mobile-app/);
  assert.match(prompt, /do not push commits/i);
  assert.match(prompt, /not proof that you have read or write permission/i);
});

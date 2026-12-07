import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SELF_CORRECTION_ATTEMPTS,
  shouldRequestSelfCorrection,
  buildSelfCorrectionPrompt,
  requestSelfCorrection
} from "../src/self-correction.js";

test("self-correction is requested only for non-passing reports within the retry limit", () => {
  assert.equal(shouldRequestSelfCorrection({ status: "warning" }, 0), true);
  assert.equal(shouldRequestSelfCorrection({ status: "failed" }, 1), true);
  assert.equal(shouldRequestSelfCorrection({ status: "passed" }, 0), false);
  assert.equal(shouldRequestSelfCorrection({ status: "warning" }, MAX_SELF_CORRECTION_ATTEMPTS), false);
});

test("correction prompt returns concrete quality findings and preserves original request", () => {
  const prompt = buildSelfCorrectionPrompt({
    request: "Build a calculator",
    report: { status: "failed", warnings: ["Broken archive"], checks: { resultTextPresent: true, archiveIntegrity: false } },
    attempt: 1
  });
  assert.match(prompt, /Build a calculator/);
  assert.match(prompt, /Broken archive/);
  assert.match(prompt, /archiveIntegrity/);
  assert.match(prompt, /same task/i);
  const schemaPrompt = buildSelfCorrectionPrompt({
    request: "Create a Self-Correction proof ZIP",
    report: { status: "failed", warnings: ["MANUS_ARTIFACT_VALIDATION_FAILED_ARTIFACT_JSON_SCHEMA_INVALID"] },
    attempt: 1
  });
  assert.match(schemaPrompt, /ordinary requested ZIP, required non-empty keys are project, test, and status/);
  assert.match(schemaPrompt, /Only a ZIP whose filename or test name identifies a Self-Correction proof requires the additional non-empty version key/);
  assert.match(schemaPrompt, /exact string completed/);
});


test("self-correction sends a concrete correction to the same Manus task and accepts its passing follow-up", async () => {
  const calls = [];
  let attempts = 0;
  const first = await requestSelfCorrection({
    request: "Build a test archive",
    taskId: "existing-manus-task",
    report: { status: "warning", warnings: ["Archive integrity not confirmed"], checks: { archiveIntegrity: false } },
    attempts: 0,
    claimCorrection: async () => ({ acquired: true, correction: { attempts: 1 } }),
    sendCorrection: async (taskId, prompt) => calls.push({ taskId, prompt }),
    markRequested: async detail => { attempts++; calls.push({ marked: "requested", detail }); },
    markReview: async detail => calls.push({ marked: "review", detail })
  });
  assert.equal(first.requested, true);
  assert.equal(first.attempt, 1);
  assert.equal(calls[0].taskId, "existing-manus-task");
  assert.match(calls[0].prompt, /Archive integrity not confirmed/);
  assert.equal(calls[1].marked, "requested");
  assert.equal(attempts, 1);

  let claimCalled = false;
  const followUp = await requestSelfCorrection({
    request: "Build a test archive",
    taskId: "existing-manus-task",
    report: { status: "passed", warnings: [] },
    attempts: 1,
    claimCorrection: async () => { claimCalled = true; return { acquired: true }; },
    sendCorrection: async () => { throw new Error("must_not_send"); },
    markRequested: async () => {},
    markReview: async () => {}
  });
  assert.equal(followUp.requested, false);
  assert.equal(claimCalled, false);
});

test("self-correction marks uncertain same-task handoff for review without retrying", async () => {
  const review = [];
  await assert.rejects(() => requestSelfCorrection({
    request: "Build a test archive",
    taskId: "existing-manus-task",
    report: { status: "failed", warnings: ["Required file missing"] },
    attempts: 0,
    claimCorrection: async () => ({ acquired: true, correction: { attempts: 1 } }),
    sendCorrection: async taskId => {
      assert.equal(taskId, "existing-manus-task");
      throw new Error("network outcome uncertain");
    },
    markRequested: async () => {},
    markReview: async detail => review.push(detail)
  }), /network outcome uncertain/);
  assert.deepEqual(review, ["MANUS_CORRECTION_SEND_UNCERTAIN: network outcome uncertain"]);
});


test("self-correction distinguishes accepted Manus handoff from failed audit persistence", async () => {
  const review = [];
  await assert.rejects(() => requestSelfCorrection({
    request: "Build a proof archive",
    taskId: "existing-manus-task",
    report: { status: "failed", warnings: ["Invalid schema"] },
    attempts: 0,
    claimCorrection: async () => ({ acquired: true, correction: { attempts: 1 } }),
    sendCorrection: async () => true,
    markRequested: async () => { throw new Error("state store unavailable"); },
    markReview: async detail => review.push(detail)
  }), error => {
    assert.equal(error.code, "MANUS_CORRECTION_SENT_STATE_UPDATE_FAILED");
    assert.equal(error.correctionSent, true);
    return true;
  });
  assert.match(review[0], /MANUS_CORRECTION_SENT_STATE_UPDATE_FAILED/);
});


test("self-correction prompt includes independent semantic review findings", () => {
  const prompt = buildSelfCorrectionPrompt({
    request: "Build an app with setup documentation.",
    report: {
      status: "warning", warnings: ["Independent reviewer found a major issue."],
      artifactReview: {
        decision: "revise", summary: "Setup is missing.",
        findings: [{ severity: "major", file: "README.md", issue: "No installation steps.", requiredChange: "Add setup instructions." }]
      }
    },
    attempt: 1
  });
  assert.match(prompt, /INDEPENDENT CONTENT REVIEW/);
  assert.match(prompt, /No installation steps/);
  assert.match(prompt, /Add setup instructions/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { evaluateExecutionQuality, evaluateTextResponseQuality } from "../src/quality-engine.js";

const goodValidation = { ok: true, sha256: "a".repeat(64), verificationLevel: "format_and_transport" };

test("quality engine passes only when artifact validation, archive and delivery are all evidenced", () => {
  const report = evaluateExecutionQuality({
    request: "Build a project",
    resultText: "Completed.",
    expectsArtifact: true,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "project.zip", validation: goodValidation, archived: true, delivered: true }],
    archiveVerified: true
  });
  assert.equal(report.status, "passed");
  assert.equal(report.checks.allArtifactsValidated, true);
  assert.equal(report.checks.allArtifactsArchived, true);
  assert.equal(report.checks.allArtifactsDelivered, true);
  assert.equal(report.validatedArtifacts, 1);
  assert.equal(report.telegramDelivered, 1);
});

test("quality engine warns when an expected artifact is missing", () => {
  const report = evaluateExecutionQuality({
    resultText: "I completed the work.",
    expectsArtifact: true,
    receivedArtifactCount: 0,
    artifacts: [],
    archiveVerified: false
  });
  assert.equal(report.status, "warning");
  assert.equal(report.checks.expectedArtifactPresent, false);
  assert.ok(report.warnings.some(item => item.includes("هیچ پیوستی")));
});

test("quality engine hard-fails received expected artifacts with missing validation evidence", () => {
  const report = evaluateExecutionQuality({
    resultText: "The archive was prepared.",
    expectsArtifact: true,
    deliveryRequired: false,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "proof.zip", validation: null, archived: false, delivered: true }],
    archiveError: "MANUS_ARTIFACT_VALIDATION_FAILED_ARTIFACT_JSON_SCHEMA_INVALID",
    archiveVerified: false
  });
  assert.equal(report.status, "failed");
  assert.equal(report.checks.allArtifactsValidated, false);
  assert.equal(report.checks.archiveIntegrity, false);
});

test("quality engine fails invalid artifacts and never marks them passed", () => {
  const report = evaluateExecutionQuality({
    resultText: "Done",
    expectsArtifact: true,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "broken.apk", validation: { ok: false }, archived: false, delivered: false }],
    archiveError: "MANUS_ARTIFACT_VALIDATION_FAILED",
    archiveVerified: false,
    deliveryFailures: [{ fileName: "broken.apk", reason: "validation_failed" }]
  });
  assert.equal(report.status, "failed");
  assert.equal(report.validatedArtifacts, 0);
  assert.equal(report.archiveVerified, false);
});

test("quality engine warns when Telegram delivery is not confirmed", () => {
  const report = evaluateExecutionQuality({
    resultText: "Output ready",
    expectsArtifact: true,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "output.txt", validation: goodValidation, archived: true, delivered: false }],
    archiveVerified: true,
    deliveryFailures: [{ fileName: "output.txt", reason: "timeout" }]
  });
  assert.equal(report.status, "warning");
  assert.equal(report.checks.allArtifactsDelivered, false);
});


test("pre-delivery quality gate ignores Telegram delivery until content is approved", () => {
  const report = evaluateExecutionQuality({
    resultText: "Ready",
    expectsArtifact: true,
    deliveryRequired: false,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "project.zip", validation: goodValidation, archived: true, delivered: false }],
    archiveVerified: true
  });
  assert.equal(report.status, "passed");
  assert.equal(report.checks.allArtifactsDelivered, true);
});


test("text response without a second reviewer is explicitly unverified", () => {
  const report = evaluateTextResponseQuality({
    resultText: "A non-empty answer.",
    provider: "gemini",
    model: "gemini-test",
    independentReview: { status: "not_required" }
  });
  assert.equal(report.status, "unverified");
  assert.equal(report.verificationLevel, "structural_only");
  assert.equal(report.checks.responsePresent, true);
  assert.equal(report.checks.independentReviewCompleted, false);
  assert.equal(report.independentReview.status, "not_required");
  assert.ok(report.warnings.some(item => item.includes("بازبینی مستقل")));
});

test("text response records a different provider review without claiming factual proof", () => {
  const report = evaluateTextResponseQuality({
    resultText: "A non-empty answer.",
    provider: "gemini",
    model: "gemini-test",
    independentReview: {
      status: "completed", provider: "openrouter", model: "reviewer-test",
      output: "Concerns found: two claims need sources."
    }
  });
  assert.equal(report.status, "reviewed");
  assert.equal(report.verificationLevel, "independent_model_review");
  assert.equal(report.independentReview.provider, "openrouter");
  assert.match(report.warnings.join(" "), /صحت factual/);
});

test("text response with no answer fails the structural check", () => {
  const report = evaluateTextResponseQuality({ resultText: "  " });
  assert.equal(report.status, "failed");
  assert.equal(report.checks.responsePresent, false);
});


test("independent artifact reviewer findings route a major content defect into correction", () => {
  const report = evaluateExecutionQuality({
    resultText: "File created.",
    expectsArtifact: true,
    deliveryRequired: false,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "app.txt", validation: goodValidation, archived: true, delivered: false }],
    archiveVerified: true,
    artifactReview: {
      status: "completed", decision: "revise", provider: "groq", model: "review-model",
      summary: "A required section is missing.",
      findings: [{ severity: "major", file: "app.txt", issue: "The requested installation steps are absent.", requiredChange: "Add installation steps." }]
    }
  });
  assert.equal(report.status, "warning");
  assert.equal(report.artifactReview.provider, "groq");
  assert.ok(report.warnings.some(item => item.includes("اصلاح خودکار لازم است")));
  assert.ok(report.warnings.some(item => item.includes("installation steps")));
});

test("binary-only artifacts do not require semantic review", () => {
  const report = evaluateExecutionQuality({
    resultText: "Image created.",
    expectsArtifact: true,
    deliveryRequired: false,
    receivedArtifactCount: 1,
    artifacts: [{ fileName: "image.png", validation: goodValidation, archived: true, delivered: false }],
    archiveVerified: true,
    artifactReview: { status: "not_applicable", decision: "not_applicable", findings: [] }
  });
  assert.equal(report.artifactReview.decision, "not_applicable");
  assert.equal(report.warnings.some(item => item.includes("بازبینی محتوایی")), false);
});

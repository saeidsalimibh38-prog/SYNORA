import test from "node:test";
import assert from "node:assert/strict";
import { dispatchIndependentArtifactReview } from "../src/artifact-review.js";

test("artifact reviewer selects a different configured provider and parses approval", async () => {
  const calls = [];
  const result = await dispatchIndependentArtifactReview({
    request: "Create a README for a calculator app.",
    artifacts: [{ fileName: "README.md", contentPreview: "# Calculator\\nInstall and run." }],
    preferredProvider: "groq",
    gateway: {
      list: () => [
        { id: "groq", mode: "text", available: true, capabilities: ["document.analyze"] },
        { id: "gemini", mode: "text", available: true, capabilities: ["document.analyze"] }
      ],
      generateText: async (provider, prompt) => {
        calls.push({ provider, prompt });
        return { provider, model: "reviewer-model", text: JSON.stringify({ decision: "approve", summary: "Requirements are covered.", findings: [] }) };
      }
    }
  });
  assert.equal(result.status, "completed");
  assert.equal(result.decision, "approve");
  assert.equal(result.provider, "groq");
  assert.equal(calls.length, 1);
  assert.match(calls[0].prompt, /ORIGINAL USER REQUEST/);
  assert.match(calls[0].prompt, /Calculator/);
});

test("artifact reviewer requests revision only with concrete major findings", async () => {
  const result = await dispatchIndependentArtifactReview({
    request: "Build an app and document setup.",
    artifacts: [{ fileName: "README.md", contentPreview: "No setup instructions." }],
    gateway: {
      list: () => [{ id: "gemini", mode: "text", available: true, capabilities: ["document.analyze"] }],
      generateText: async () => ({ provider: "gemini", model: "reviewer", text: JSON.stringify({
        decision: "revise", summary: "Setup is missing.",
        findings: [{ severity: "major", file: "README.md", issue: "No installation steps.", required_change: "Add setup instructions." }]
      }) })
    }
  });
  assert.equal(result.status, "completed");
  assert.equal(result.decision, "revise");
  assert.equal(result.findings[0].severity, "major");
});

test("artifact reviewer never calls a model when only opaque binary artifacts are present", async () => {
  let called = false;
  const result = await dispatchIndependentArtifactReview({
    request: "Create an image.",
    artifacts: [{ fileName: "image.png", contentPreview: "" }],
    gateway: { list: () => [], generateText: async () => { called = true; } }
  });
  assert.equal(result.status, "not_applicable");
  assert.equal(called, false);
});

test("artifact reviewer receives persisted initial-stage evidence during same-task correction", async () => {
  let reviewedPrompt = "";
  const result = await dispatchIndependentArtifactReview({
    request: "Create a staged Self-Correction proof ZIP: first submit an incomplete artifact, then correct it in the same task.",
    artifacts: [{ fileName: "SYNORA-SELF-CORRECTION-PROOF-v2.zip", contentPreview: "test.json: project, test, status=completed, version=1" }],
    priorStageEvidence: [{
      attempt: 1,
      fileName: "SYNORA-SELF-CORRECTION-PROOF.zip",
      sha256: "a".repeat(64),
      sizeBytes: 374,
      checks: { semanticJson: false, archiveStructure: true }
    }, {
      attempt: 2,
      fileName: "SYNORA-SELF-CORRECTION-PROOF-v1.zip",
      sha256: "b".repeat(64),
      sizeBytes: 390,
      checks: { semanticJson: true, archiveStructure: true }
    }],
    gateway: {
      list: () => [{ id: "groq", mode: "text", available: true, capabilities: ["document.analyze"] }],
      generateText: async (_provider, prompt) => {
        reviewedPrompt = prompt;
        return { provider: "groq", text: JSON.stringify({ decision: "approve", summary: "Corrected artifact satisfies the requirements.", findings: [] }) };
      }
    }
  });
  assert.equal(result.decision, "approve");
  assert.match(reviewedPrompt, /PRIOR SELF-CORRECTION STAGE EVIDENCE/);
  assert.match(reviewedPrompt, /a{64}/);
  assert.match(reviewedPrompt, /Assess the current attached artifact as the corrected\/final revision/);
});

test("reviewer cannot force revision with vague findings only", async () => {
  const result = await dispatchIndependentArtifactReview({
    request: "Create a note.",
    artifacts: [{ fileName: "note.txt", contentPreview: "A note." }],
    gateway: {
      list: () => [{ id: "groq", mode: "text", available: true, capabilities: ["document.analyze"] }],
      generateText: async () => ({ provider: "groq", text: JSON.stringify({
        decision: "revise", summary: "Could be better.",
        findings: [{ severity: "minor", file: "note.txt", issue: "Could be more detailed." }]
      }) })
    }
  });
  assert.equal(result.decision, "insufficient_evidence");
});

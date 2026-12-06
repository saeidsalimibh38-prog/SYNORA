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

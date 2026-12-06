import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SELF_CORRECTION_ATTEMPTS,
  shouldRequestSelfCorrection,
  buildSelfCorrectionPrompt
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
});

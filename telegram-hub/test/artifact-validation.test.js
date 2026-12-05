import test from "node:test";
import assert from "node:assert/strict";
import { validateArtifact } from "../src/artifact-validation.js";

test("valid PNG signature is accepted and fingerprinted", async () => {
  const bytes = new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]);
  const result = await validateArtifact({ fileName: "image.png", mimeType: "image/png", bytes });
  assert.equal(result.ok, true);
  assert.equal(result.detectedType, "png");
  assert.equal(result.checks.signature, true);
  assert.equal(result.sha256.length, 64);
});

test("extension and actual signature mismatch is rejected", async () => {
  const bytes = new TextEncoder().encode("not a real PDF");
  const result = await validateArtifact({ fileName: "report.pdf", mimeType: "application/pdf", bytes });
  assert.equal(result.ok, false);
  assert.equal(result.error, "artifact_signature_mismatch");
});

test("JSON files must parse, not merely contain UTF-8 text", async () => {
  const result = await validateArtifact({
    fileName: "data.json",
    mimeType: "application/json",
    bytes: new TextEncoder().encode("{broken")
  });
  assert.equal(result.ok, false);
  assert.equal(result.checks.signature, false);
});

test("empty and oversized artifacts are rejected", async () => {
  const empty = await validateArtifact({ fileName: "empty.txt", bytes: new Uint8Array() });
  assert.equal(empty.error, "artifact_empty");
  const large = await validateArtifact({ fileName: "large.txt", bytes: new Uint8Array(15 * 1024 * 1024 + 1) });
  assert.equal(large.error, "artifact_size_invalid");
});

test("unknown extensions are reported as transport-only rather than falsely format-verified", async () => {
  const result = await validateArtifact({ fileName: "opaque.custom", bytes: new TextEncoder().encode("payload") });
  assert.equal(result.ok, true);
  assert.equal(result.verificationLevel, "transport_only");
  assert.equal(result.warnings.length, 1);
});

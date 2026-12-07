import test from "node:test";
import assert from "node:assert/strict";
import { validateArtifact } from "../src/artifact-validation.js";


function makeZipWithFiles(files) {
  const localParts = [], centralParts = [];
  let localOffset = 0;
  const crc32 = bytes => { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); } return (crc ^ 0xffffffff) >>> 0; };
  for (const [entryName, value] of Object.entries(files)) {
    const name = new TextEncoder().encode(entryName), data = new TextEncoder().encode(value);
    const local = new Uint8Array(30 + name.length + data.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint32(14, crc32(data), true);
    lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true);
    local.set(name, 30); local.set(data, 30 + name.length); localParts.push(local);
    const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint32(16, crc32(data), true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true); cv.setUint32(42, localOffset, true); central.set(name, 46); centralParts.push(central);
    localOffset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, Object.keys(files).length, true); ev.setUint16(10, Object.keys(files).length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, localOffset, true);
  return new Uint8Array([...localParts, ...centralParts, end].flatMap(part => [...part]));
}

function makeZip(entryNames) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const entryName of entryNames) {
    const name = new TextEncoder().encode(entryName);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    localParts.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, localOffset, true);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entryNames.length, true);
  ev.setUint16(10, entryNames.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, localOffset, true);
  return new Uint8Array([...localParts, ...centralParts, end].flatMap(part => [...part]));
}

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

test("ZIP artifacts require a valid central directory, not only a PK header", async () => {
  const valid = await validateArtifact({ fileName: "project.zip", bytes: makeZip(["README.txt"]) });
  assert.equal(valid.ok, true);
  assert.equal(valid.checks.archiveStructure, true);

  const malformed = await validateArtifact({
    fileName: "broken.zip",
    bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])
  });
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error, "artifact_archive_invalid");
});

test("APK artifacts must contain AndroidManifest.xml at archive root", async () => {
  const valid = await validateArtifact({ fileName: "application.apk", bytes: makeZip(["AndroidManifest.xml", "classes.dex"]) });
  assert.equal(valid.ok, true);
  assert.equal(valid.checks.apkManifest, true);

  const ordinaryZip = await validateArtifact({ fileName: "not-an-app.apk", bytes: makeZip(["README.txt"]) });
  assert.equal(ordinaryZip.ok, false);
  assert.equal(ordinaryZip.error, "artifact_apk_manifest_missing");
});

test("test.json inside ZIP is semantically validated and missing required status is rejected", async () => {
  const incomplete = makeZipWithFiles({
    "README.txt": "SYNORA test",
    "test.json": JSON.stringify({ project: "SYNORA", test: "live-execution-and-self-correction", version: "1.0" })
  });
  const invalid = await validateArtifact({ fileName: "test.zip", bytes: incomplete });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error, "artifact_json_schema_invalid");
  assert.ok(invalid.warnings.some(item => item.includes("status")));

  const complete = makeZipWithFiles({
    "README.txt": "SYNORA test",
    "test.json": JSON.stringify({ project: "SYNORA", test: "live-execution-and-self-correction", version: "1.0", status: "completed" })
  });
  const valid = await validateArtifact({ fileName: "test.zip", bytes: complete });
  assert.equal(valid.ok, true);
  assert.equal(valid.checks.semanticJson, true);
});

test("ordinary attachment-test ZIP does not require an unrequested version field", async () => {
  const bytes = makeZipWithFiles({
    "README.txt": "SYNORA Telegram attachment delivery test.",
    "test.json": JSON.stringify({
      project: "SYNORA",
      test: "telegram_attachment_delivery",
      status: "success",
      agent: "Manus"
    })
  });
  const result = await validateArtifact({ fileName: "SYNORA_ATTACHMENT_TEST.zip", bytes });
  assert.equal(result.ok, true);
  assert.equal(result.checks.semanticJson, true);
});

test("test archives must include the test.json manifest", async () => {
  const result = await validateArtifact({
    fileName: "SYNORA_SELF_CORRECTION_LIVE_TEST.zip",
    bytes: makeZipWithFiles({ "README.txt": "No manifest included" })
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "artifact_json_schema_invalid");
  assert.ok(result.warnings.some(item => item.includes("test.json")));
});


test("self-correction proof ZIP rejects pending even when test field omits self-correction", async () => {
  const bytes = makeZipWithFiles({
    "test.json": JSON.stringify({
      project: "SYNORA",
      test: "proof artifact",
      version: "1.0",
      status: "pending"
    })
  });
  const result = await validateArtifact({
    fileName: "SYNORA_SELF_CORRECTION_PROOF_2026.zip",
    bytes
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "artifact_json_schema_invalid");
  assert.ok(result.warnings.some(item => item.includes("دقیقاً completed")));
});

test("self-correction proof ZIP accepts completed manifest with ordinary test label", async () => {
  const bytes = makeZipWithFiles({
    "test.json": JSON.stringify({
      project: "SYNORA",
      test: "proof artifact",
      version: "1.0",
      status: "completed"
    })
  });
  const result = await validateArtifact({
    fileName: "SYNORA_SELF_CORRECTION_PROOF_2026.zip",
    bytes
  });
  assert.equal(result.ok, true);
  assert.equal(result.checks.semanticJson, true);
});

test("test ZIP requires exactly one root-level test.json", async () => {
  const nested = makeZipWithFiles({
    "docs/test.json": JSON.stringify({
      project: "SYNORA",
      test: "proof artifact",
      version: "1.0",
      status: "completed"
    })
  });
  const result = await validateArtifact({
    fileName: "SYNORA_SELF_CORRECTION_PROOF_2026.zip",
    bytes: nested
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "artifact_json_schema_invalid");
  assert.ok(result.warnings.some(item => item.includes("ریشه ZIP")));
});


test("standard application/json MIME is compatible with valid JSON text", async () => {
  const result = await validateArtifact({
    fileName: "final_validation.json",
    mimeType: "application/json; charset=utf-8",
    bytes: new TextEncoder().encode(JSON.stringify({ ok: true, status: "passed" }))
  });
  assert.equal(result.ok, true);
  assert.equal(result.detectedType, "text");
  assert.equal(result.warnings.some(item => item.includes("MIME")), false);
});

test("common ZIP MIME aliases are compatible with ZIP signatures", async () => {
  const result = await validateArtifact({
    fileName: "proof.zip",
    mimeType: "application/x-zip-compressed",
    bytes: makeZip(["README.txt"])
  });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.some(item => item.includes("MIME")), false);
});


test("plain text artifacts expose bounded readable content for semantic review", async () => {
  const result = await validateArtifact({
    fileName: "README.md",
    mimeType: "text/markdown",
    bytes: new TextEncoder().encode("# App\\n\\nThe requested calculator is ready.\\napi_key=sk-example-secret-value")
  });
  assert.equal(result.ok, true);
  assert.equal(result.contentReviewable, true);
  assert.match(result.contentPreview, /requested calculator/);
  assert.doesNotMatch(result.contentPreview, /sk-example-secret-value/);
});

test("opaque binary artifacts are not exposed to semantic reviewers", async () => {
  const result = await validateArtifact({
    fileName: "photo.png",
    mimeType: "image/png",
    bytes: new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0])
  });
  assert.equal(result.contentReviewable, false);
  assert.equal(result.contentPreview, "");
});

test("ZIP source bundles expose only bounded readable project files", async () => {
  const bytes = makeZipWithFiles({
    "README.md": "# Calculator\\nContains add and subtract.",
    "src/app.js": "export function add(a,b){ return a+b; }",
    ".env": "GROQ_API_KEY=secret-value",
    "node_modules/pkg/index.js": "ignored"
  });
  const result = await validateArtifact({ fileName: "calculator.zip", bytes });
  assert.equal(result.ok, true);
  assert.equal(result.contentReviewable, true);
  assert.match(result.contentPreview, /Calculator/);
  assert.match(result.contentPreview, /function add/);
  assert.doesNotMatch(result.contentPreview, /secret-value/);
  assert.doesNotMatch(result.contentPreview, /ignored/);
});

test("SHA-256 sidecars are parsed as readable checksum text instead of unknown binaries", async () => {
  const digest = "a".repeat(64);
  const valid = await validateArtifact({
    fileName: "smart-calculator-source.zip.sha256",
    mimeType: "text/plain",
    bytes: new TextEncoder().encode(digest + "  smart-calculator-source.zip\\n")
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.verificationLevel, "format_and_transport");
  assert.equal(valid.contentReviewable, true);
  assert.equal(valid.checks.semanticJson, true);
  assert.equal(valid.warnings.some(item => item.includes("ساختار داخلی این پسوند")), false);

  const invalid = await validateArtifact({
    fileName: "smart-calculator-source.zip.sha256",
    mimeType: "text/plain",
    bytes: new TextEncoder().encode("not-a-checksum")
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.checks.semanticJson, false);
});

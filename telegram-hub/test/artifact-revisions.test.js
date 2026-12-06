import test from "node:test";
import assert from "node:assert/strict";
import { selectFinalManusAttachments } from "../src/artifact-revisions.js";

test("self-correction keeps all revisions in archive candidates but selects only the newest for final review", () => {
  const files = [
    { file_name: "synora-self-correction-test-v1.zip" },
    { file_name: "synora-self-correction-test-v2.zip" },
    { file_name: "synora-self-correction-audit-report.json" }
  ];
  assert.deepEqual(
    selectFinalManusAttachments(files).map(item => item.file_name),
    ["synora-self-correction-test-v2.zip"]
  );
});

test("revision selection leaves unrelated attachments untouched", () => {
  const files = [{ file_name: "app.apk" }, { file_name: "report.pdf" }];
  assert.deepEqual(selectFinalManusAttachments(files), files);
});

test("revision selection chooses highest numeric version rather than last array item", () => {
  const files = [
    { file_name: "self-correction-v10.zip" },
    { file_name: "self-correction-v2.zip" },
    { file_name: "self-correction-v1.zip" }
  ];
  assert.deepEqual(selectFinalManusAttachments(files).map(item => item.file_name), ["self-correction-v10.zip"]);
});


test("self-correction proof ZIP is the only deliverable; JSON evidence remains archive-only", () => {
  const files = [
    { file_name: "SYNORA_SELF_CORRECTION_PROOF_2026.zip" },
    { file_name: "SYNORA_EXECUTION_REPORT.json" },
    { file_name: "final_validation.json" },
    { file_name: "delivery_receipt.json" },
    { file_name: "mime_evidence_attempt_2.json" }
  ];
  assert.deepEqual(
    selectFinalManusAttachments(files).map(item => item.file_name),
    ["SYNORA_SELF_CORRECTION_PROOF_2026.zip"]
  );
});

test("generic project artifacts select only the newest version and suppress the unversioned base", () => {
  const files = [
    { file_name: "smart-calculator-source.zip" },
    { file_name: "smart-calculator-source-v1.zip" },
    { file_name: "smart-calculator-source-v2.zip" },
    { file_name: "smart-calculator-source.zip.sha256" },
    { file_name: "README.md" }
  ];
  assert.deepEqual(
    selectFinalManusAttachments(files).map(item => item.file_name),
    ["smart-calculator-source-v2.zip", "README.md"]
  );
});

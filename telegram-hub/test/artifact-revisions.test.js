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
    ["synora-self-correction-test-v2.zip", "synora-self-correction-audit-report.json"]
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

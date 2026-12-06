import test from "node:test";
import assert from "node:assert/strict";
import { extractLedgerJobId, isLedgerLookupRequest, selectLedgerJob } from "../src/ledger-intent.js";

test("natural-language status and latest-task requests are recognized", () => {
  assert.equal(isLedgerLookupRequest("گزارش آخرین تسک SYNORA را بده"), true);
  assert.equal(isLedgerLookupRequest("وضعیت Task قبلی را نشان بده"), true);
  assert.equal(isLedgerLookupRequest("سلام، یک پروژه بساز"), false);
  assert.equal(isLedgerLookupRequest("/ledger"), false);
});

test("latest matching Self-Correction job is selected from owner-scoped Ledger results", () => {
  const jobs = [
    { id: "older", createdAt: 10, text: "Create a report" },
    { id: "newer-other", createdAt: 30, text: "Build a calculator" },
    { id: "newer-correction", createdAt: 20, text: "SYNORA_SELF_CORRECTION_LIVE_TEST.zip" }
  ];
  assert.equal(selectLedgerJob(jobs, "گزارش آخرین Task").id, "newer-other");
  assert.equal(selectLedgerJob(jobs, "گزارش آزمایش Self-Correction").id, "newer-correction");
});

test("topic-specific lookup returns not found instead of an unrelated latest job", () => {
  const jobs = [
    { id: "latest-unrelated", createdAt: 30, text: "Build a calculator" },
    { id: "older-unrelated", createdAt: 10, text: "Create a report" }
  ];
  assert.equal(selectLedgerJob(jobs, "گزارش آخرین Task آزمایش Self-Correction"), null);
});

test("explicit UUID is extracted for direct Ledger lookup", () => {
  const id = "b8d56005-3e3f-4e50-99da-06dde2d32abe";
  assert.equal(extractLedgerJobId("گزارش Task با شناسه " + id), id);
});

import test from "node:test";
import assert from "node:assert/strict";
import { extractLedgerFilename, extractLedgerJobId, isLedgerLookupRequest, selectLedgerJob } from "../src/ledger-intent.js";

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

test("UUID quoted inside a copied Ledger report is not treated as an explicit command", () => {
  const id = "b3ff5afa-5d74-4127-9a58-edc71647bea3";
  assert.equal(extractLedgerJobId("گزارش قبلی شناسه: " + id + " را بررسی کن"), null);
  assert.equal(extractLedgerJobId("/ledger " + id), id);
});

test("exact filename lookup preserves a job matched by its durable delivery receipt", () => {
  const jobs = [
    { id: "receipt-match", createdAt: 20, text: "Run the live Self-Correction Engine test" }
  ];
  assert.equal(
    selectLedgerJob(jobs, "گزارش SYNORA_SELF_CORRECTION_LIVE_TEST.zip", { filenameAlreadyFiltered: true })?.id,
    "receipt-match"
  );
});

test("exact ZIP filename lookup does not select an older generic correction review", () => {
  const jobs = [
    { id: "old-code-review", createdAt: 10, text: "اصلاح سه مورد Self-Correction در کد SYNORA" },
    { id: "newer-unrelated", createdAt: 30, text: "Build a calculator" }
  ];
  assert.equal(
    selectLedgerJob(jobs, "گزارش Task مربوط به SYNORA_SELF_CORRECTION_LIVE_TEST.zip"),
    null
  );
});

test("exact ZIP filename lookup selects only the job that requested that artifact", () => {
  const jobs = [
    { id: "old-code-review", createdAt: 10, text: "اصلاح سه مورد Self-Correction در کد SYNORA" },
    { id: "actual-test", createdAt: 20, text: "Create SYNORA_SELF_CORRECTION_LIVE_TEST.zip with missing status" }
  ];
  assert.equal(
    selectLedgerJob(jobs, "گزارش Task مربوط به SYNORA_SELF_CORRECTION_LIVE_TEST.zip").id,
    "actual-test"
  );
});

test("literal ZIP lookup does not collapse hyphens and underscores", () => {
  const jobs = [
    { id: "wrong-punctuation", createdAt: 20, text: "Create SYNORA-SELF_CORRECTION_LIVE_TEST.zip" }
  ];
  assert.equal(
    selectLedgerJob(jobs, "گزارش Task مربوط به SYNORA_SELF_CORRECTION_LIVE_TEST.zip"),
    null
  );
});

test("topic-specific lookup returns not found instead of an unrelated latest job", () => {
  const jobs = [
    { id: "latest-unrelated", createdAt: 30, text: "Build a calculator" },
    { id: "older-unrelated", createdAt: 10, text: "Create a report" }
  ];
  assert.equal(selectLedgerJob(jobs, "گزارش آخرین Task آزمایش Self-Correction"), null);
});

test("UUID is extracted only from an explicit /ledger command", () => {
  const id = "b8d56005-3e3f-4e50-99da-06dde2d32abe";
  assert.equal(extractLedgerJobId("گزارش Task با شناسه " + id), null);
  assert.equal(extractLedgerJobId("/ledger " + id), id);
});

test("exact ZIP filename is extracted consistently for lookup and explicit-ID reports", () => {
  assert.equal(
    extractLedgerFilename("گزارش SYNORA_SELF_CORRECTION_LIVE_TEST.zip را پیدا کن"),
    "SYNORA_SELF_CORRECTION_LIVE_TEST.zip"
  );
  assert.equal(extractLedgerFilename("گزارش آخرین Task را بده"), "");
});

test("new natural-language work requests mentioning reports, tests, tasks, or requests are not Ledger lookups", () => {
  assert.equal(isLedgerLookupRequest("برای آزمایش Self-Correction یک فایل ZIP بساز و گزارش کنترل کیفیت را هم ثبت کن"), false);
  assert.equal(isLedgerLookupRequest("یک Task جدید برای آزمایش اصلاح خودکار ایجاد کن"), false);
  assert.equal(isLedgerLookupRequest("لطفاً این درخواست را اجرا کن و گزارش نتیجه را آماده کن"), false);
  assert.equal(isLedgerLookupRequest("یک گزارش از آزمایش جدید تولید کن"), false);
});

test("explicit requests to retrieve an existing task report remain Ledger lookups", () => {
  assert.equal(isLedgerLookupRequest("گزارش آخرین تسک SYNORA را بده"), true);
  assert.equal(isLedgerLookupRequest("وضعیت Task قبلی را نشان بده"), true);
  assert.equal(isLedgerLookupRequest("لطفاً گزارش Task با شناسه پیگیری را نمایش بده"), true);
});


test("full Ledger report retrieval phrasing is classified as a lookup, not new work", () => {
  assert.equal(
    isLedgerLookupRequest("گزارش یکپارچه درخواست آزمون Self-Correction مربوط به فایل synora-self-correction-test.zip را نمایش بده"),
    true
  );
  assert.equal(
    isLedgerLookupRequest("گزارش یکپارچه نتیجه پروژه را بساز"),
    false
  );
});

test("Ledger lookup jobs cannot select themselves by quoted ZIP filename or topic", () => {
  const jobs = [
    { id: "lookup", createdAt: 30, text: "گزارش آخرین درخواست مربوط به فایل synora-self-correction-test.zip" },
    { id: "original", createdAt: 10, text: "Create a test package for Self-Correction" }
  ];
  assert.equal(
    selectLedgerJob(
      jobs,
      "گزارش آخرین درخواست مربوط به فایل synora-self-correction-test.zip",
      { filenameAlreadyFiltered: true }
    )?.id,
    "original"
  );
});

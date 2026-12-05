import test from "node:test";
import assert from "node:assert/strict";
import { PROJECT_MARKER, isProjectIssue, projectName, projectStatus, pageCount } from "../src/telegram-inbox-worker.js";

const owner = { login: "saeidsalimibh38-prog" };

test("recognizes only owner-created Project Thread issues", () => {
  assert.equal(isProjectIssue({ number: 1, title: "[SYNORA-PROJECT] Atlas", body: PROJECT_MARKER, user: owner }), true);
  assert.equal(isProjectIssue({ number: 2, title: "[SYNORA] execution", body: PROJECT_MARKER, user: { login: "someone-else" } }), false);
  assert.equal(isProjectIssue({ number: 3, title: "[SYNORA-INBOX] request", body: "<!-- SYNORA_TELEGRAM_INBOX -->", user: owner }), false);
  assert.equal(isProjectIssue({ number: 4, title: "PR", body: PROJECT_MARKER, user: owner, pull_request: {} }), false);
});

test("normalizes project display data and pagination", () => {
  assert.equal(projectName({ title: "[SYNORA-PROJECT]  Atlas " }), "Atlas");
  assert.equal(projectStatus({ state: "open" }), "فعال");
  assert.equal(projectStatus({ state: "closed" }), "بسته/آرشیو شده");
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(8), 1);
  assert.equal(pageCount(9), 2);
});

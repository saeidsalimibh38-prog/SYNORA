import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  dedupeKey,
  formatTelegramStatus,
  isAuthorizedComment,
  isAllowedActor,
  makeStatusComment,
  parseStatusComment
} from "../src/manus-status.js";

function event(overrides = {}) {
  return {
    schema: "synora-status/v1",
    event_id: "evt-1",
    project_id: "project-a",
    status: "checkpoint",
    phase: "تست",
    summary: "checkpoint واقعی ثبت شد",
    checkpoint: "commit 123abc",
    ...overrides
  };
}

test("deduplicates the same event but keeps concurrent projects distinct", () => {
  const first = dedupeKey({ repository: "o/r", issueNumber: 105, event: event() });
  const same = dedupeKey({ repository: "o/r", issueNumber: 105, event: event() });
  const otherProject = dedupeKey({ repository: "o/r", issueNumber: 105, event: event({ project_id: "project-b" }) });
  assert.equal(first, same);
  assert.notEqual(first, otherProject);
});

test("accepts only the explicit Manus actor allowlist or GitHub Actions bot", () => {
  assert.equal(isAllowedActor("github-actions[bot]"), true);
  assert.equal(isAllowedActor("manus-bot", "manus-bot"), true);
  assert.equal(isAllowedActor("random-user", "manus-bot"), false);
  assert.equal(isAllowedActor("manus-bot", "other-bot"), false);
});

test("rejects an unauthorized structured comment while preserving issue-owner control", () => {
  const body = makeStatusComment(event());
  assert.equal(isAuthorizedComment({
    issueAuthor: "owner",
    repositoryOwner: "owner",
    commentAuthor: "random-user",
    body,
    configuredActors: "manus-bot"
  }), false);
  assert.equal(isAuthorizedComment({
    issueAuthor: "owner",
    repositoryOwner: "owner",
    commentAuthor: "manus-bot",
    body,
    configuredActors: "manus-bot"
  }), true);
  assert.equal(isAuthorizedComment({
    issueAuthor: "owner",
    repositoryOwner: "owner",
    commentAuthor: "owner",
    body
  }), true);
  assert.equal(isAuthorizedComment({
    issueAuthor: "other-owner",
    repositoryOwner: "owner",
    commentAuthor: "owner",
    body
  }), false);
});

test("relays ordinary Manus comments only when the actor is allowlisted", () => {
  const args = {
    issueAuthor: "owner",
    repositoryOwner: "owner",
    body: "Manus update: files have been inspected."
  };
  assert.equal(isAuthorizedComment({ ...args, commentAuthor: "manus-bot", configuredActors: "manus-bot" }), true);
  assert.equal(isAuthorizedComment({ ...args, commentAuthor: "random-user", configuredActors: "manus-bot" }), false);
  assert.equal(isAuthorizedComment({ ...args, commentAuthor: "owner" }), true);
});

test("formats ordinary comments for Telegram without internal markers", () => {
  const output = execFileSync(process.execPath, ["scripts/format-manus-comment.mjs"], {
    encoding: "utf8",
    env: { ...process.env, COMMENT_BODY: "A normal Manus update.\n<!-- internal marker -->", ISSUE_NUMBER: "105" }
  });
  assert.equal(output, "A normal Manus update.");
});

test("formats structured Manus status comments without exposing the JSON marker", () => {
  const body = makeStatusComment(event({ status: "running", checkpoint: "" }));
  const output = execFileSync(process.execPath, ["scripts/format-manus-comment.mjs"], {
    encoding: "utf8",
    env: { ...process.env, COMMENT_BODY: body, ISSUE_NUMBER: "105" }
  });
  assert.match(output, /در حال اجرا/);
  assert.doesNotMatch(output, /SYNORA_STATUS/);
});

test("rejects incomplete status reports instead of inventing missing fields", () => {
  const incomplete = `<!-- SYNORA_STATUS ${JSON.stringify({
    schema: "synora-status/v1",
    event_id: "evt-incomplete",
    project_id: "project-a",
    status: "paused",
    summary: "توقف گزارش شد"
  })} -->`;
  const parsed = parseStatusComment(incomplete);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /checkpoint or resume_point/);
});

test("requires an error detail for an error event", () => {
  const parsed = parseStatusComment(`<!-- SYNORA_STATUS ${JSON.stringify(event({ status: "error", checkpoint: "", error: "" }))} -->`);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /error is required/);
});

test("accepts Worker acceptance without claiming Manus has started", () => {
  const parsed = parseStatusComment(`<!-- SYNORA_STATUS ${JSON.stringify(event({ status: "accepted", checkpoint: "" }))} -->`);
  assert.equal(parsed.ok, true);
  assert.match(formatTelegramStatus(parsed.event, 105), /پذیرش درخواست توسط Worker Preview/);
});

test("formats only observed fields in the Telegram message", () => {
  const message = formatTelegramStatus(event({ files: ["src/manus-status.js"], commits: ["123abc"] }), 105);
  assert.match(message, /SYNORA #105/);
  assert.match(message, /src\/manus-status.js/);
  assert.match(message, /123abc/);
  assert.doesNotMatch(message, /در حال انجام/);
});

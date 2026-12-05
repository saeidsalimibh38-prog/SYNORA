import test from "node:test";
import assert from "node:assert/strict";
import { createTelegramInboxIssue, saveManusAttachmentsToGitHub } from "../src/github.js";

test("Telegram inbox creates a review-only GitHub issue with return markers", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      number: 123,
      html_url: "https://github.com/saeidsalimibh38-prog/SYNORA/issues/123"
    }), { status: 201, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await createTelegramInboxIssue(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      { job: { id: "job-123" }, chatId: "-5338351363", ownerId: "5777213371", text: "Build an Android app" }
    );
    const body = JSON.parse(captured.options.body);
    assert.equal(result.number, 123);
    assert.equal(captured.url, "https://api.github.com/repos/saeidsalimibh38-prog/SYNORA/issues");
    assert.equal(captured.options.headers.authorization, "Bearer test-token");
    assert.match(body.title, /^\[SYNORA-INBOX\]/);
    assert.match(body.body, /<!-- SYNORA_TELEGRAM_INBOX -->/);
    assert.match(body.body, /<!-- SYNORA_TELEGRAM_CHAT_ID:-5338351363 -->/);
    assert.match(body.body, /<!-- SYNORA_JOB_ID:job-123 -->/);
    assert.doesNotMatch(body.body, /<!-- SYNORA_MANUS_REQUEST -->/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub inbox rejects missing token without a network request", async () => {
  await assert.rejects(
    () => createTelegramInboxIssue({}, { job: { id: "job-1" }, chatId: "-1", ownerId: "2", text: "hello" }),
    error => error.code === "GITHUB_BRIDGE_NOT_CONFIGURED"
  );
});


test("Manus output attachment is downloaded, validated, and committed with verified Git blob integrity", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  const header = new TextEncoder().encode("blob " + bytes.length + "\0");
  const payload = new Uint8Array(header.length + bytes.length);
  payload.set(header);
  payload.set(bytes, header.length);
  const digest = await crypto.subtle.digest("SHA-1", payload);
  const blobSha = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === "https://files.example/output.zip") {
      return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.length) } });
    }
    if (String(url).includes("api.github.com/repos/") && options.method === "PUT") {
      const body = JSON.parse(options.body);
      assert.equal(body.content, "UEsDBAAAAAA=");
      return new Response(JSON.stringify({
        content: {
          html_url: "https://github.com/saeidsalimibh38-prog/SYNORA/blob/main/artifacts/manus/task_123/01-output.zip",
          sha: blobSha,
          size: bytes.length
        }
      }), { status: 201, headers: { "content-type": "application/json" } });
    }
    throw new Error("Unexpected fetch: " + url);
  };
  try {
    const result = await saveManusAttachmentsToGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      "task_123",
      [{ file_name: "output.zip", url: "https://files.example/output.zip", size_bytes: bytes.length }]
    );
    assert.equal(result.length, 1);
    assert.equal(result[0].file_name, "output.zip");
    assert.equal(result[0].size_bytes, bytes.length);
    assert.equal(result[0].verification.githubIntegrity, true);
    assert.equal(result[0].verification.githubBlobSha, blobSha);
    assert.ok(result[0].url.includes("artifacts/manus/task_123"));
    assert.ok(result[0].raw_url.includes("raw.githubusercontent.com"));
    assert.equal(calls.length, 2);
    assert.equal(calls[1].options.method, "PUT");
    assert.equal(calls[1].options.headers.authorization, "Bearer test-token");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus artifact relay rejects non-HTTPS download URLs before fetching", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error("network must not be called");
  };
  try {
    await assert.rejects(
      () => saveManusAttachmentsToGitHub(
        { GITHUB_ACTIONS_TOKEN: "test-token" },
        "task_123",
        [{ file_name: "bad.bin", url: "http://files.example/bad.bin" }]
      ),
      error => error.code === "MANUS_ATTACHMENT_URL_INVALID"
    );
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Manus archive listing reads only the requested branch and returns file metadata", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (url, options = {}) => {
    requestedUrl = String(url);
    assert.equal(options.headers.authorization, "Bearer test-token");
    return new Response(JSON.stringify([
      {
        name: "01-output.zip",
        path: "artifacts/manus/task_123/01-output.zip",
        type: "file",
        size: 1680,
        html_url: "https://github.com/saeidsalimibh38-prog/SYNORA/blob/rebuild/telegram-hub-v1/artifacts/manus/task_123/01-output.zip",
        download_url: "https://raw.githubusercontent.com/saeidsalimibh38-prog/SYNORA/rebuild/telegram-hub-v1/artifacts/manus/task_123/01-output.zip",
        sha: "abc123"
      },
      { name: "other", path: "artifacts/manus/task_123/other", type: "dir" }
    ]), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const { listManusTaskArtifactsFromGitHub } = await import("../src/github.js");
    const files = await listManusTaskArtifactsFromGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" }, "task_123", "rebuild/telegram-hub-v1"
    );
    assert.match(requestedUrl, /\\?ref=rebuild%2Ftelegram-hub-v1$/);
    assert.equal(files.length, 1);
    assert.equal(files[0].file_name, "01-output.zip");
    assert.equal(files[0].size_bytes, 1680);
    assert.equal(files[0].githubBlobSha, "abc123");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus archive listing returns an empty list for a task with no archive", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 404 });
  try {
    const { listManusTaskArtifactsFromGitHub } = await import("../src/github.js");
    const files = await listManusTaskArtifactsFromGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" }, "task_123", "rebuild/telegram-hub-v1"
    );
    assert.deepEqual(files, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

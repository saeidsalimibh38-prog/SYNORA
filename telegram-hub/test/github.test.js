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
  const bytes = new Uint8Array(22);
  new DataView(bytes.buffer).setUint32(0, 0x06054b50, true);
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
      assert.equal(body.content, Buffer.from(bytes).toString("base64"));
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
      [{ file_name: "output.zip", url: "https://files.example/output.zip", size_bytes: bytes.length }],
      "rebuild/telegram-hub-v1"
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
    assert.match(calls[1].url, /\/contents\/artifacts\/manus\/task_123\/[a-f0-9]{12}-01-output\.zip\?ref=rebuild%2Ftelegram-hub-v1$/);
    assert.equal(JSON.parse(calls[1].options.body).branch, "rebuild/telegram-hub-v1");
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
    const results = await saveManusAttachmentsToGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      "task_123",
      [{ file_name: "bad.bin", url: "http://files.example/bad.bin" }]
    );
    assert.equal(called, false);
    assert.equal(results.length, 1);
    assert.equal(results[0].verification.ok, false);
    assert.equal(results[0].verification.githubIntegrity, false);
    assert.match(results[0].verification.error, /MANUS_ATTACHMENT_URL_INVALID/);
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
    assert.match(requestedUrl, /\?ref=rebuild%2Ftelegram-hub-v1$/);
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


test("Manus projects create one canonical GitHub issue and append follow-ups idempotently", async () => {
  const { appendTelegramProjectIssueUpdate } = await import("../src/github.js");
  const originalFetch = globalThis.fetch;
  const calls = [];
  const project = { id: "project-uuid-123", name: "اپ حسابداری" };
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push({ target, options });
    if (target.includes("/search/issues?")) {
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    if (target.endsWith("/issues") && options.method === "POST") {
      const body = JSON.parse(options.body);
      assert.match(body.body, /SYNORA_PROJECT_ID:project-uuid-123/);
      assert.match(body.body, /درخواست آغازین/);
      return new Response(JSON.stringify({ number: 456, html_url: "https://github.com/saeidsalimibh38-prog/SYNORA/issues/456" }), { status: 201 });
    }
    if (target.endsWith("/issues/456/comments?per_page=100")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (target.endsWith("/issues/456/comments") && options.method === "POST") {
      assert.match(JSON.parse(options.body).body, /SYNORA_JOB_ID:job-2/);
      return new Response(JSON.stringify({ id: 1 }), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + target);
  };
  try {
    const first = await appendTelegramProjectIssueUpdate(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      { project, job: { id: "job-1" }, chatId: "-5338351363", ownerId: "5777213371", text: "ساخت نسخه اولیه" }
    );
    assert.equal(first.githubIssueNumber, 456);
    assert.equal(first.githubIssueUrl, "https://github.com/saeidsalimibh38-prog/SYNORA/issues/456");

    const second = await appendTelegramProjectIssueUpdate(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      { project: { ...project, ...first }, job: { id: "job-2" }, chatId: "-5338351363", ownerId: "5777213371", text: "افزودن گزارش‌ها" }
    );
    assert.equal(second.githubIssueNumber, 456);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].options.method, "POST");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub project continuation does not post a duplicate comment after a retry", async () => {
  const { appendTelegramProjectIssueUpdate } = await import("../src/github.js");
  const originalFetch = globalThis.fetch;
  let postCount = 0;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.endsWith("/issues/456/comments?per_page=100")) {
      return new Response(JSON.stringify([{ body: "<!-- SYNORA_JOB_ID:job-retry -->" }]), { status: 200 });
    }
    if (target.endsWith("/issues/456/comments") && options.method === "POST") postCount++;
    throw new Error("Unexpected fetch: " + target);
  };
  try {
    await appendTelegramProjectIssueUpdate(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      { project: { id: "p", name: "پروژه", githubIssueNumber: 456 }, job: { id: "job-retry" }, chatId: "-5338351363", ownerId: "5777213371", text: "ادامه" }
    );
    assert.equal(postCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub project issue close archives the issue without deleting repository content", async () => {
  const { closeTelegramProjectIssue } = await import("../src/github.js");
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options = {}) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({ state: "closed" }), { status: 200 });
  };
  try {
    await closeTelegramProjectIssue({ GITHUB_ACTIONS_TOKEN: "test-token" }, 456);
    assert.equal(captured.options.method, "PATCH");
    assert.equal(JSON.parse(captured.options.body).state, "closed");
    assert.match(captured.url, /issues\/456$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus archive listing hides every ZIP request marker", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify([
    { type: "file", name: "01-output.txt", path: "artifacts/manus/task_123/01-output.txt", size: 12, html_url: "https://github.com/file", download_url: "https://raw.githubusercontent.com/file" },
    { type: "file", name: "ZIP_REQUESTED.json", path: "artifacts/manus/task_123/ZIP_REQUESTED.json", size: 10, html_url: "https://github.com/marker" },
    { type: "file", name: "ZIP_REQUESTED_TEST.json", path: "artifacts/manus/task_123/ZIP_REQUESTED_TEST.json", size: 10, html_url: "https://github.com/test-marker" }
  ]), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const { listManusTaskArtifactsFromGitHub } = await import("../src/github.js");
    const files = await listManusTaskArtifactsFromGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" }, "task_123", "rebuild/telegram-hub-v1"
    );
    assert.deepEqual(files.map(file => file.file_name), ["01-output.txt"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus ZIP archive request writes a marker only to the isolated Preview archive branch", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (!options.method || options.method === "GET") return new Response("{}", { status: 404 });
    assert.equal(options.method, "PUT");
    const body = JSON.parse(options.body);
    assert.equal(body.branch, "rebuild/telegram-hub-v1");
    assert.equal(body.message, "Request Manus ZIP archive for task task_123");
    const marker = JSON.parse(atob(body.content));
    assert.equal(marker.taskId, "task_123");
    assert.ok(marker.requestedAt);
    return new Response(JSON.stringify({
      content: { path: "artifacts/manus/task_123/ZIP_REQUESTED.json" },
      commit: { sha: "commit-zip-request" }
    }), { status: 201, headers: { "content-type": "application/json" } });
  };
  try {
    const { requestManusArchiveZip } = await import("../src/github.js");
    const result = await requestManusArchiveZip(
      { GITHUB_ACTIONS_TOKEN: "test-token" }, "task_123", "rebuild/telegram-hub-v1"
    );
    assert.equal(result.taskId, "task_123");
    assert.equal(result.commitSha, "commit-zip-request");
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /ZIP_REQUESTED\.json\?ref=rebuild%2Ftelegram-hub-v1$/);
    assert.equal(calls[1].options.headers.authorization, "Bearer test-token");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus ZIP archive request rejects any branch other than the Preview archive branch", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("network must not be called"); };
  try {
    const { requestManusArchiveZip } = await import("../src/github.js");
    await assert.rejects(
      () => requestManusArchiveZip({ GITHUB_ACTIONS_TOKEN: "test-token" }, "task_123", "main"),
      error => error.code === "GITHUB_ARCHIVE_BRANCH_INVALID"
    );
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Manus corrections with the same filename are archived as separate immutable versions", async () => {
  const originalFetch = globalThis.fetch;
  const versions = {
    first: new TextEncoder().encode("first corrected artifact candidate"),
    second: new TextEncoder().encode("second corrected artifact candidate")
  };
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === "https://files.example/first.txt") {
      return new Response(versions.first, { status: 200 });
    }
    if (String(url) === "https://files.example/second.txt") {
      return new Response(versions.second, { status: 200 });
    }
    if (String(url).includes("/contents/") && options.method === "PUT") {
      const body = JSON.parse(options.body);
      const bytes = new Uint8Array(Buffer.from(body.content, "base64"));
      const header = new TextEncoder().encode("blob " + bytes.length + "\0");
      const payload = new Uint8Array(header.length + bytes.length);
      payload.set(header);
      payload.set(bytes, header.length);
      const digest = await crypto.subtle.digest("SHA-1", payload);
      const blobSha = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      const path = decodeURIComponent(String(url).split("/contents/")[1].split("?")[0]);
      return new Response(JSON.stringify({
        content: {
          html_url: "https://github.com/saeidsalimibh38-prog/SYNORA/blob/rebuild/telegram-hub-v1/" + path,
          sha: blobSha,
          size: bytes.length
        }
      }), { status: 201, headers: { "content-type": "application/json" } });
    }
    throw new Error("Unexpected fetch: " + url);
  };
  try {
    await saveManusAttachmentsToGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      "task_123",
      [{ file_name: "result.txt", url: "https://files.example/first.txt" }],
      "rebuild/telegram-hub-v1"
    );
    await saveManusAttachmentsToGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      "task_123",
      [{ file_name: "result.txt", url: "https://files.example/second.txt" }],
      "rebuild/telegram-hub-v1"
    );
    const putCalls = calls.filter(item => item.options.method === "PUT");
    assert.equal(putCalls.length, 2);
    const paths = putCalls.map(item => decodeURIComponent(String(item.url).split("/contents/")[1].split("?")[0]));
    assert.notEqual(paths[0], paths[1]);
    assert.match(paths[0], /artifacts\/manus\/task_123\/[a-f0-9]{12}-01-result\.txt$/);
    assert.match(paths[1], /artifacts\/manus\/task_123\/[a-f0-9]{12}-01-result\.txt$/);
    assert.equal(JSON.parse(putCalls[0].options.body).branch, "rebuild/telegram-hub-v1");
    assert.equal(JSON.parse(putCalls[1].options.body).branch, "rebuild/telegram-hub-v1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Manus artifact archive isolates per-file failures and continues archiving later outputs", async () => {
  const originalFetch = globalThis.fetch;
  const bytes = new TextEncoder().encode("valid output");
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === "https://files.example/bad.txt") return new Response("no", { status: 503 });
    if (String(url) === "https://files.example/good.txt") return new Response(bytes, { status: 200 });
    if (String(url).includes("/contents/") && options.method === "PUT") {
      const body = JSON.parse(options.body);
      const data = new Uint8Array(Buffer.from(body.content, "base64"));
      const header = new TextEncoder().encode("blob " + data.length + "\0");
      const payload = new Uint8Array(header.length + data.length);
      payload.set(header); payload.set(data, header.length);
      const digest = await crypto.subtle.digest("SHA-1", payload);
      const sha = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
      const path = decodeURIComponent(String(url).split("/contents/")[1].split("?")[0]);
      return new Response(JSON.stringify({ content: { html_url: "https://github.com/" + path, sha, size: data.length } }), { status: 201 });
    }
    throw new Error("Unexpected fetch: " + url);
  };
  try {
    const results = await saveManusAttachmentsToGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" }, "task_123",
      [
        { file_name: "broken.txt", url: "https://files.example/bad.txt" },
        { file_name: "good.txt", url: "https://files.example/good.txt" }
      ], "rebuild/telegram-hub-v1"
    );
    assert.equal(results.length, 2);
    assert.equal(results[0].verification.githubIntegrity, false);
    assert.equal(results[1].verification.githubIntegrity, true);
    assert.equal(results[1].verification.ok, true);
    assert.ok(calls.some(item => item.options.method === "PUT" && item.url.includes("good.txt")));
  } finally { globalThis.fetch = originalFetch; }
});

test("Manus SHA-256 sidecars are matched against the paired ZIP regardless of attachment order", async () => {
  const originalFetch = globalThis.fetch;
  const zipBytes = new Uint8Array(22);
  new DataView(zipBytes.buffer).setUint32(0, 0x06054b50, true);
  const digestBytes = await crypto.subtle.digest("SHA-256", zipBytes);
  const actualDigest = Array.from(new Uint8Array(digestBytes), byte => byte.toString(16).padStart(2, "0")).join("");
  let sidecarBytes = new TextEncoder().encode(actualDigest + "  output.zip\\n");

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === "https://files.example/output.zip") {
      return new Response(zipBytes, { status: 200, headers: { "content-type": "application/zip" } });
    }
    if (target === "https://files.example/output.zip.sha256") {
      return new Response(sidecarBytes, { status: 200, headers: { "content-type": "text/plain" } });
    }
    if (target.includes("api.github.com/repos/") && options.method === "PUT") {
      const body = JSON.parse(options.body);
      const bytes = new Uint8Array(Buffer.from(body.content, "base64"));
      const header = new TextEncoder().encode("blob " + bytes.length + "\\0");
      const payload = new Uint8Array(header.length + bytes.length);
      payload.set(header);
      payload.set(bytes, header.length);
      const blobDigest = await crypto.subtle.digest("SHA-1", payload);
      const blobSha = Array.from(new Uint8Array(blobDigest), byte => byte.toString(16).padStart(2, "0")).join("");
      return new Response(JSON.stringify({
        content: { html_url: "https://github.com/file", sha: blobSha, size: bytes.length }
      }), { status: 201, headers: { "content-type": "application/json" } });
    }
    throw new Error("Unexpected fetch: " + target);
  };

  try {
    const run = (taskId) => saveManusAttachmentsToGitHub(
      { GITHUB_ACTIONS_TOKEN: "test-token" },
      taskId,
      [
        { file_name: "output.zip.sha256", url: "https://files.example/output.zip.sha256" },
        { file_name: "output.zip", url: "https://files.example/output.zip" }
      ],
      "rebuild/telegram-hub-v1"
    );

    const valid = await run("task_checksum_valid");
    assert.equal(valid[0].verification.ok, true);
    assert.equal(valid[0].verification.checks.sha256Matches, true);
    assert.equal(valid[0].verification.checks.sha256TargetPresent, true);

    sidecarBytes = new TextEncoder().encode("0".repeat(64) + "  output.zip\\n");
    const invalid = await run("task_checksum_invalid");
    assert.equal(invalid[0].verification.githubIntegrity, true);
    assert.equal(invalid[0].verification.checks.sha256Matches, false);
    assert.equal(invalid[0].verification.ok, false);
    assert.equal(invalid[0].verification.error, "MANUS_SHA256_SIDECAR_MISMATCH");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

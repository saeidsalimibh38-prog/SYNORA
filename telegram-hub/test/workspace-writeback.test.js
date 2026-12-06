import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeManusProjectArtifacts } from "../src/core/workspace-writeback.js";

const indexText = [
  "# SYNORA Project Index",
  "| Project | Path | Status | Notes |",
  "|---|---|---|---|",
  "| Calculator experiment | `experiments/calculator/` | `available` | Existing responsive calculator. |",
  "",
  "## Registry rules",
  "- Add a row only after the project folder and its manifest are committed."
].join("\n");

function gitSha(bytes) {
  return createHash("sha1").update(Buffer.concat([
    Buffer.from("blob " + bytes.length + "\0"), Buffer.from(bytes)
  ])).digest("hex");
}

function makeFetch(extraFiles = [], extraBlobs = []) {
  const files = new Map([
    ["experiments/PROJECT_INDEX.md", Buffer.from(indexText)],
    ...extraFiles.map(([path, bytes]) => [path, Buffer.from(bytes)])
  ]);
  const writes = [];
  const blobs = new Map(extraBlobs);
  let headSha = "a".repeat(40);
  let treeSha = "b".repeat(40);
  let pendingTree = [];
  let pendingCommitSha = null;
  let commits = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    if (url.hostname === "manus.example") {
      return new Response("A valid SYNORA deliverable.\n", {
        status: 200, headers: { "content-type": "text/plain" }
      });
    }
    const contentsPrefix = "/repos/saeidsalimibh38-prog/SYNORA/contents/";
    const gitPrefix = "/repos/saeidsalimibh38-prog/SYNORA/git/";
    if (url.pathname.startsWith(contentsPrefix)) {
      const path = url.pathname.slice(contentsPrefix.length).split("/").map(decodeURIComponent).join("/");
      assert.equal(url.searchParams.get("ref"), "synora-workspace");
      assert.equal(init.method || "GET", "GET");
      const found = files.get(path);
      if (!found) return new Response("Not found", { status: 404 });
      const bytes = Buffer.isBuffer(found) ? found : found.bytes;
      const sha = Buffer.isBuffer(found) ? gitSha(bytes) : found.sha;
      return Response.json({
        encoding: "base64", content: bytes.toString("base64"), sha,
        size: bytes.length, html_url: "https://github.com/example/" + path
      });
    }
    assert.ok(url.pathname.startsWith(gitPrefix), url.pathname);
    const route = url.pathname.slice(gitPrefix.length);
    if (route === "ref/heads/synora-workspace" && (!init.method || init.method === "GET")) {
      return Response.json({ object: { sha: headSha } });
    }
    if (route === "commits/" + headSha && (!init.method || init.method === "GET")) {
      return Response.json({ tree: { sha: treeSha } });
    }
    if (route === "trees/" + treeSha + "?recursive=1" || (route.startsWith("trees/") && url.searchParams.get("recursive") === "1" && init.method !== "POST")) {
      return Response.json({ truncated: false, tree: [...files.entries()].map(([path, value]) => {
        const bytes = Buffer.isBuffer(value) ? value : value.bytes;
        return { path, type: "blob", mode: "100644", sha: Buffer.isBuffer(value) ? gitSha(bytes) : value.sha, size: bytes.length };
      }) });
    }
    if (route === "blobs" && init.method === "POST") {
      const body = JSON.parse(init.body);
      const bytes = Buffer.from(body.content, "base64");
      const sha = gitSha(bytes);
      blobs.set(sha, bytes);
      return Response.json({ sha });
    }
    if (route === "trees" && init.method === "POST") {
      const body = JSON.parse(init.body);
      pendingTree = body.tree;
      treeSha = "c".repeat(40);
      return Response.json({ sha: treeSha });
    }
    if (route === "commits" && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(body.parents[0], headSha);
      commits += 1;
      pendingCommitSha = "d".repeat(39) + String(commits);
      return Response.json({ sha: pendingCommitSha });
    }
    if (route === "refs/heads/synora-workspace" && init.method === "PATCH") {
      const body = JSON.parse(init.body);
      assert.equal(body.sha, pendingCommitSha);
      for (const entry of pendingTree) {
        const bytes = blobs.get(entry.sha) || [...files.values()].map(value => Buffer.isBuffer(value) ? value : value.bytes)
          .find(value => gitSha(value) === entry.sha);
        assert.ok(bytes, "tree references an existing or newly created blob");
        files.set(entry.path, { bytes, sha: entry.sha });
        writes.push({ path: entry.path, bytes: bytes.toString("utf8") });
      }
      headSha = pendingCommitSha;
      return Response.json({ ref: "refs/heads/synora-workspace", object: { sha: headSha } });
    }
    throw new Error("Unexpected GitHub request: " + init.method + " " + route);
  };
  return { fetchImpl, files, writes, get commits() { return commits; } };
}

test("write-back creates a new project folder, deliverables, manifest and index row on synora-workspace", async () => {
  const mock = makeFetch();
  const result = await writeManusProjectArtifacts({ GITHUB_ACTIONS_TOKEN: "test-token" }, {
    project: { name: "Weather Dashboard", description: "A compact weather dashboard." },
    taskId: "Task_12345678",
    attachments: [{ file_name: "source.txt", url: "https://manus.example/source.txt", size_bytes: 28 }],
    fetchImpl: mock.fetchImpl,
    now: new Date("2026-12-06T00:00:00.000Z")
  });
  assert.equal(result.written, true);
  assert.equal(result.branch, "synora-workspace");
  assert.equal(result.project_id, "weather-dashboard");
  assert.equal(result.files.length, 1);
  assert.match(result.commit, /^[0-9a-f]{40}$/);
  assert.equal(mock.commits, 1);
  assert.ok(mock.files.has("experiments/weather-dashboard/SYNORA_PROJECT.json"));
  assert.ok(mock.files.has("experiments/weather-dashboard/README.md"));
  assert.ok(mock.files.has("experiments/weather-dashboard/deliverables/Task_12345678/01-source.txt"));
  assert.ok([...mock.files.keys()].some(path => path.startsWith("artifacts/manus/Task_12345678/")));
  const index = mock.writes.find(item => item.path === "experiments/PROJECT_INDEX.md").bytes;
  assert.match(index, /experiments\/weather-dashboard\//);
  const manifest = JSON.parse(mock.writes.find(item => item.path.endsWith("SYNORA_PROJECT.json")).bytes);
  assert.equal(manifest.status, "needs_verification");
  assert.equal(manifest.artifacts[0].verified, true);
});

test("write-back is a no-op for empty attachment sets", async () => {
  const result = await writeManusProjectArtifacts({ GITHUB_ACTIONS_TOKEN: "test-token" }, {
    project: { name: "No output" }, taskId: "Task_12345678", attachments: [],
    fetchImpl: async () => { throw new Error("must not fetch"); }
  });
  assert.deepEqual(result, { written: false, reason: "NO_ATTACHMENTS" });
});

test("write-back rejects missing credentials and malformed task IDs", async () => {
  await assert.rejects(() => writeManusProjectArtifacts({}, {
    project: {}, taskId: "Task_12345678", attachments: [{ url: "https://manus.example/a.txt" }]
  }), error => error.code === "WORKSPACE_WRITE_NOT_CONFIGURED");
  await assert.rejects(() => writeManusProjectArtifacts({ GITHUB_ACTIONS_TOKEN: "x" }, {
    project: {}, taskId: "../unsafe", attachments: [{ url: "https://manus.example/a.txt" }]
  }), error => error.code === "WORKSPACE_WRITE_TASK_ID_INVALID");
});

test("write-back reuses an already verified Manus archive blob without downloading it again", async () => {
  const archivedBytes = Buffer.from("Verified archived calculator source.\\n");
  const archivedPath = "artifacts/manus/Task_12345678/abc123-01-source.txt";
  const archivedSha = gitSha(archivedBytes);
  const existingManifest = Buffer.from(JSON.stringify({
    schema_version: 1, project_id: "calculator", name: "Calculator experiment",
    status: "available", summary: "Existing calculator", repository: "saeidsalimibh38-prog/SYNORA",
    branch: "synora-workspace", path: "experiments/calculator/", entry_points: [],
    test_record: { status: "not_recorded" }, artifacts: [], latest_commit: null, updated_at: "2026-12-01", notes: []
  }));
  const mock = makeFetch([
    ["experiments/calculator/SYNORA_PROJECT.json", existingManifest]
  ], [[archivedSha, archivedBytes]]);
  const result = await writeManusProjectArtifacts({ GITHUB_ACTIONS_TOKEN: "test-token" }, {
    project: { name: "Existing Calculator", workspaceProjectId: "calculator" },
    taskId: "Task_12345678",
    attachments: [{
      file_name: "source.txt", path: archivedPath, size_bytes: archivedBytes.length,
      url: "https://manus.example/should-not-be-downloaded",
      verification: { githubIntegrity: true, githubBlobSha: archivedSha, githubSizeBytes: archivedBytes.length,
        sha256: createHash("sha256").update(archivedBytes).digest("hex") }
    }],
    fetchImpl: async (input, init = {}) => {
      if (new URL(input).hostname === "manus.example") throw new Error("archive should be reused");
      return mock.fetchImpl(input, init);
    }
  });
  assert.equal(result.written, true);
  assert.equal(result.files[0].rawPath, archivedPath);
  assert.equal(mock.commits, 1);
  const deliverable = mock.files.get("experiments/calculator/deliverables/Task_12345678/01-source.txt");
  assert.equal(deliverable.sha, archivedSha);
});

test("write-back reuses a verified blob from the archive branch without downloading it", async () => {
  const archivedBytes = Buffer.from("Cross-branch verified source file.\\n");
  const archivedPath = "artifacts/manus/Task_87654321/123456789abc-01-source.txt";
  const archivedSha = gitSha(archivedBytes);
  const existingManifest = Buffer.from(JSON.stringify({
    schema_version: 1, project_id: "calculator", name: "Calculator experiment",
    status: "available", summary: "Existing calculator", repository: "saeidsalimibh38-prog/SYNORA",
    branch: "synora-workspace", path: "experiments/calculator/", entry_points: [],
    test_record: { status: "not_recorded" }, artifacts: [], latest_commit: null, updated_at: "2026-12-01", notes: []
  }));
  const mock = makeFetch([["experiments/calculator/SYNORA_PROJECT.json", existingManifest]], [[archivedSha, archivedBytes]]);
  const result = await writeManusProjectArtifacts({ GITHUB_ACTIONS_TOKEN: "test-token" }, {
    project: { name: "Existing Calculator", workspaceProjectId: "calculator" },
    taskId: "Task_87654321",
    attachments: [{
      file_name: "source.txt", path: archivedPath, size_bytes: archivedBytes.length,
      url: "https://manus.example/must-not-download",
      verification: { githubIntegrity: true, githubBlobSha: archivedSha, githubSizeBytes: archivedBytes.length,
        sha256: createHash("sha256").update(archivedBytes).digest("hex") }
    }],
    fetchImpl: async (input, init = {}) => {
      if (new URL(input).hostname === "manus.example") throw new Error("archive must be reused");
      return mock.fetchImpl(input, init);
    }
  });
  assert.equal(result.written, true);
  assert.equal(result.files[0].rawPath, archivedPath);
  assert.equal(mock.commits, 1);
  assert.equal(mock.files.get(archivedPath).sha, archivedSha);
  assert.equal(mock.files.get("experiments/calculator/deliverables/Task_87654321/01-source.txt").sha, archivedSha);
});

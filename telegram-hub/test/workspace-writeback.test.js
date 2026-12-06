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

function makeFetch() {
  const files = new Map([
    ["experiments/PROJECT_INDEX.md", Buffer.from(indexText)]
  ]);
  const writes = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    if (url.hostname === "manus.example") {
      return new Response("A valid SYNORA deliverable.\n", {
        status: 200, headers: { "content-type": "text/plain" }
      });
    }
    const prefix = "/repos/saeidsalimibh38-prog/SYNORA/contents/";
    assert.ok(url.pathname.startsWith(prefix), url.pathname);
    const path = url.pathname.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
    assert.equal(url.searchParams.get("ref") || (init.body && JSON.parse(init.body).branch), "synora-workspace");
    if (init.method === "PUT") {
      const body = JSON.parse(init.body);
      const bytes = Buffer.from(body.content, "base64");
      const sha = gitSha(bytes);
      const value = { bytes, sha };
      files.set(path, value);
      writes.push({ path, bytes: bytes.toString("utf8") });
      return Response.json({ content: { sha, size: bytes.length, html_url: "https://github.com/example/" + path } });
    }
    const found = files.get(path);
    if (!found) return new Response("Not found", { status: 404 });
    const bytes = Buffer.isBuffer(found) ? found : found.bytes;
    const sha = Buffer.isBuffer(found) ? gitSha(bytes) : found.sha;
    return Response.json({
      encoding: "base64", content: bytes.toString("base64"), sha, size: bytes.length,
      html_url: "https://github.com/example/" + path
    });
  };
  return { fetchImpl, files, writes };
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

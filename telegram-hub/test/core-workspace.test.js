import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceGateway } from "../src/core/workspace.js";
import { buildManusProjectPrompt } from "../src/project-prompt.js";

const index = [
  "# SYNORA Project Index",
  "| Project | Path | Status | Notes |",
  "|---|---|---|---|",
  "| Calculator experiment | `experiments/calculator/` | `available` | Existing calculator. |"
].join("\n");
const manifest = {
  schema_version: 1, project_id: "calculator", name: "Calculator experiment",
  status: "available", summary: "Responsive calculator.", repository: "saeidsalimibh38-prog/SYNORA",
  branch: "synora-workspace", path: "experiments/calculator/",
  entry_points: ["experiments/calculator/index.html", "experiments/calculator/calculator.js"],
  test_record: { status: "previously_passed", command: "npm test", result: "Prior report: 9 tests." },
  artifacts: [], latest_commit: null, updated_at: "2026-12-06"
};
function fileResponse(content) {
  return new Response(JSON.stringify({ encoding: "base64", content: Buffer.from(content).toString("base64") }), { status: 200 });
}
function mockFetch(url) {
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("ref"), "synora-workspace");
  if (parsed.pathname.endsWith("/experiments/PROJECT_INDEX.md")) return fileResponse(index);
  if (parsed.pathname.endsWith("/experiments/calculator/SYNORA_PROJECT.json")) return fileResponse(JSON.stringify(manifest));
  if (parsed.pathname.endsWith("/experiments/calculator/README.md")) return fileResponse("# Calculator\nA safe read-only test.");
  throw new Error("Unexpected path " + parsed.pathname);
}

test("Workspace Gateway lists projects from the canonical index on synora-workspace", async () => {
  const gateway = createWorkspaceGateway({ GITHUB_ACTIONS_TOKEN: "test-secret" }, mockFetch);
  assert.deepEqual(await gateway.listProjects(), [{
    name: "Calculator experiment", slug: "calculator", path: "experiments/calculator/",
    status: "available", notes: "Existing calculator."
  }]);
});

test("Workspace Gateway reads and validates a project manifest and README", async () => {
  const gateway = createWorkspaceGateway({ GITHUB_ACTIONS_TOKEN: "test-secret" }, mockFetch);
  const project = await gateway.getProject("calculator");
  assert.equal(project.project_id, "calculator");
  assert.equal(project.branch, "synora-workspace");
  assert.equal(project.readme, "# Calculator\nA safe read-only test.");
  assert.deepEqual(project.entry_points, manifest.entry_points);
  assert.equal(JSON.stringify(project).includes("test-secret"), false);
});

test("Workspace Gateway searches without mutating workspace state", async () => {
  const gateway = createWorkspaceGateway({ GITHUB_ACTIONS_TOKEN: "test-secret" }, mockFetch);
  assert.equal((await gateway.findProject("calc")).length, 1);
  assert.equal((await gateway.findProject("missing")).length, 0);
});

test("Workspace Gateway fails closed when credentials are absent", async () => {
  const gateway = createWorkspaceGateway({});
  await assert.rejects(() => gateway.listProjects(), error => error.code === "WORKSPACE_NOT_CONFIGURED");
});

test("Workspace Gateway rejects path-like project references", async () => {
  const gateway = createWorkspaceGateway({ GITHUB_ACTIONS_TOKEN: "test-secret" }, mockFetch);
  await assert.rejects(() => gateway.getProject("../calculator"), error => error.code === "WORKSPACE_PROJECT_NOT_FOUND");
});

test("project prompt includes read-only Workspace context and forbids false write-back claims", () => {
  const prompt = buildManusProjectPrompt("Continue the calculator project", {
    intent: "project.build",
    expectedOutputs: ["source_project"],
    execution: { workflow: { steps: [{ order: 1, title: "Analyze", goal: "Inspect the existing project" }] } }
  }, {
    project_id: "calculator", name: "Calculator experiment", status: "available",
    repository: "saeidsalimibh38-prog/SYNORA", branch: "synora-workspace",
    path: "experiments/calculator/", summary: "Responsive web calculator.",
    entry_points: ["experiments/calculator/index.html", "experiments/calculator/calculator.js"],
    test_record: { status: "previously_passed", command: "npm test", result: "9 tests reported previously." },
    readme: "# Synora Calculator"
  });
  assert.ok(prompt.includes("experiments/calculator/"));
  assert.match(prompt, /synora-workspace/);
  assert.match(prompt, /read-only/i);
  assert.match(prompt, /do not claim that you personally committed or pushed/i);
  assert.match(prompt, /# Synora Calculator/);
});

test("ordinary project prompts remain compatible without Workspace context", () => {
  const prompt = buildManusProjectPrompt("Build a calculator", { intent: "project.build" });
  assert.match(prompt, /Build a calculator/);
  assert.doesNotMatch(prompt, /EXISTING SYNORA WORKSPACE PROJECT/);
});

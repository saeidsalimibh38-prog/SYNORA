import test from "node:test";
import assert from "node:assert/strict";
import { runGuardianCheck, formatGuardianReport } from "../src/guardian.js";

const originalFetch = globalThis.fetch;
const json = value => new Response(JSON.stringify(value), { status: 200 });
const encoded = value => Buffer.from(value, "utf8").toString("base64");

test("Guardian reads GitHub, Workspace and Actions and persists an observed healthy report", async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    const address = String(url);
    calls.push({ address, method: options.method || "GET" });
    if (address === "https://api.github.com/repos/saeidsalimibh38-prog/SYNORA") {
      return json({ default_branch: "main", private: false });
    }
    if (address.includes("/contents/experiments/PROJECT_INDEX.md")) {
      return json({ encoding: "base64", content: encoded("| Calculator | `experiments/calculator/` | in_progress | Basic calculator project |\n") });
    }
    if (address.includes("/actions/runs?per_page=100")) {
      return json({ total_count: 12, workflow_runs: [{ name: "Telegram Hub Preview", status: "completed", conclusion: "success", updated_at: "2026-12-06T09:00:00Z", html_url: "https://github.com/example/run/1" }] });
    }
    throw new Error("UNEXPECTED_GITHUB_REQUEST");
  };
  try {
    let persisted = null;
    const report = await runGuardianCheck({ GITHUB_ACTIONS_TOKEN: "test-token" }, async value => { persisted = value; });
    assert.equal(report.status, "healthy");
    assert.equal(report.checks.github.defaultBranch, "main");
    assert.equal(report.checks.workspace.projectCount, 1);
    assert.equal(report.checks.workflows.totalCount, 12);
    assert.equal(report.checks.workflows.latest.conclusion, "success");
    assert.equal(persisted.checkedAt, report.checkedAt);
    assert.equal(calls.length, 3);
    assert.ok(calls.every(call => call.method === "GET"));
    assert.doesNotMatch(formatGuardianReport(report), /test-token/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Guardian reports missing GitHub access without exposing secrets", async () => {
  const report = await runGuardianCheck({});
  assert.equal(report.status, "degraded");
  assert.equal(report.checks.github.status, "error");
  assert.equal(report.checks.workspace.status, "error");
  assert.equal(report.checks.workflows.status, "error");
  assert.doesNotMatch(formatGuardianReport(report), /Bearer|token|secret/i);
});


test("Guardian marks a failed latest GitHub Actions run as degraded", async () => {
  globalThis.fetch = async url => {
    const address = String(url);
    if (address === "https://api.github.com/repos/saeidsalimibh38-prog/SYNORA") {
      return json({ default_branch: "main", private: true });
    }
    if (address.includes("/contents/experiments/PROJECT_INDEX.md")) {
      return json({ encoding: "base64", content: encoded("| Calculator | `experiments/calculator/` | in_progress | Basic calculator project |\\n") });
    }
    if (address.includes("/actions/runs?per_page=100")) {
      return json({ total_count: 13, workflow_runs: [{ name: "Telegram Hub Checks", status: "completed", conclusion: "failure", updated_at: "2026-12-06T09:30:00Z", html_url: "https://github.com/example/run/2" }] });
    }
    throw new Error("UNEXPECTED_GITHUB_REQUEST");
  };
  try {
    const report = await runGuardianCheck({ GITHUB_ACTIONS_TOKEN: "test-token" });
    assert.equal(report.status, "degraded");
    assert.equal(report.checks.workflows.status, "error");
    assert.ok(report.errors.includes("WORKFLOW_FAILURES_1"));
    assert.match(formatGuardianReport(report), /failure/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Guardian detects a failed workflow even when another workflow ran successfully later", async () => {
  globalThis.fetch = async url => {
    const address = String(url);
    if (address === "https://api.github.com/repos/saeidsalimibh38-prog/SYNORA") {
      return json({ default_branch: "main", private: true });
    }
    if (address.includes("/contents/experiments/PROJECT_INDEX.md")) {
      return json({ encoding: "base64", content: encoded("| Calculator | `experiments/calculator/` | in_progress | Basic calculator project |\\n") });
    }
    if (address.includes("/actions/runs?per_page=100")) {
      return json({ total_count: 20, workflow_runs: [
        { workflow_id: 1, name: "Preview Deploy", status: "completed", conclusion: "success", updated_at: "2026-12-06T10:00:00Z" },
        { workflow_id: 2, name: "Contract Checks", status: "completed", conclusion: "failure", updated_at: "2026-12-06T09:55:00Z" },
        { workflow_id: 2, name: "Contract Checks", status: "completed", conclusion: "success", updated_at: "2026-12-06T08:00:00Z" }
      ] });
    }
    throw new Error("UNEXPECTED_GITHUB_REQUEST");
  };
  try {
    const report = await runGuardianCheck({ GITHUB_ACTIONS_TOKEN: "test-token" });
    assert.equal(report.status, "degraded");
    assert.equal(report.checks.workflows.failedWorkflows.length, 1);
    assert.equal(report.checks.workflows.failedWorkflows[0].name, "Contract Checks");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { runGuardianCheck, formatGuardianReport } from "../src/guardian.js";

test("Guardian fails closed and reports missing GitHub access without exposing secrets", async () => {
  const report = await runGuardianCheck({});
  assert.equal(report.status, "degraded");
  assert.equal(report.checks.github.status, "error");
  assert.equal(report.checks.workspace.status, "error");
  assert.equal(report.checks.workflows.status, "error");
  assert.ok(report.errors.length >= 2);
  assert.doesNotMatch(formatGuardianReport(report), /Bearer|token|secret/i);
});

test("Guardian report formatter includes check time and observed counts", () => {
  const report = {
    status: "healthy",
    checkedAt: Date.parse("2026-12-06T12:00:00.000Z"),
    durationMs: 42,
    checks: {
      github: { status: "ok", defaultBranch: "main" },
      workspace: { status: "ok", projectCount: 3 },
      workflows: { status: "ok", totalCount: 27, latest: { name: "Preview", status: "completed", conclusion: "success", updatedAt: "2026-12-06T11:59:00Z" } }
    },
    errors: []
  };
  const output = formatGuardianReport(report);
  assert.match(output, /2026-12-06T12:00:00.000Z/);
  assert.match(output, /3 پروژه/);
  assert.match(output, /27 اجرای/);
  assert.match(output, /Preview/);
});

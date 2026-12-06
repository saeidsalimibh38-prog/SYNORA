import { createWorkspaceGateway } from "./core/workspace.js";

const REPOSITORY = "saeidsalimibh38-prog/SYNORA";

async function githubGet(env, path) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    const error = new Error("GITHUB_NOT_CONFIGURED");
    error.code = "GITHUB_NOT_CONFIGURED";
    throw error;
  }
  const response = await fetch("https://api.github.com/repos/" + REPOSITORY + path, {
    method: "GET",
    headers: {
      accept: "application/vnd.github+json",
      authorization: "Bearer " + token.trim(),
      "user-agent": "SYNORA-Guardian",
      "x-github-api-version": "2022-11-28"
    },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const error = new Error("GITHUB_HTTP_" + response.status);
    error.code = "GITHUB_HTTP_" + response.status;
    throw error;
  }
  return response.json();
}

export async function runGuardianCheck(env, persist) {
  const startedAt = Date.now();
  const report = {
    checkedAt: startedAt,
    status: "healthy",
    repository: REPOSITORY,
    checks: {
      github: { status: "unknown" },
      workspace: { status: "unknown", projectCount: null },
      workflows: { status: "unknown", totalCount: null, latest: null }
    },
    errors: []
  };

  try {
    const repository = await githubGet(env, "");
    report.checks.github = {
      status: "ok",
      defaultBranch: String(repository.default_branch || "unknown"),
      visibility: repository.private ? "private" : "public"
    };
  } catch (error) {
    report.checks.github = { status: "error" };
    report.errors.push(String(error?.code || "GITHUB_CHECK_FAILED").slice(0, 100));
  }

  try {
    const projects = await createWorkspaceGateway(env).listProjects();
    report.checks.workspace = { status: "ok", projectCount: projects.length };
  } catch (error) {
    report.checks.workspace = { status: "error", projectCount: null };
    report.errors.push(String(error?.code || "WORKSPACE_CHECK_FAILED").slice(0, 100));
  }

  try {
    const runs = await githubGet(env, "/actions/runs?per_page=100");
    const workflowRuns = Array.isArray(runs.workflow_runs) ? runs.workflow_runs : [];
    const latest = workflowRuns[0] || null;
    const failedConclusions = new Set(["failure", "timed_out", "action_required", "startup_failure"]);
    const latestByWorkflow = new Map();
    for (const run of workflowRuns) {
      const key = String(run.workflow_id || run.name || "unknown");
      if (!latestByWorkflow.has(key)) latestByWorkflow.set(key, run);
    }
    const failedWorkflows = [...latestByWorkflow.values()]
      .filter(run => failedConclusions.has(String(run.conclusion || "").toLowerCase()))
      .slice(0, 10)
      .map(run => ({
        name: String(run.name || "Workflow").slice(0, 100),
        conclusion: String(run.conclusion || "failure").slice(0, 40),
        updatedAt: run.updated_at || null,
        url: run.html_url || null
      }));
    report.checks.workflows = {
      status: failedWorkflows.length ? "error" : "ok",
      totalCount: Number(runs.total_count || 0),
      latest: latest ? {
        name: String(latest.name || "Workflow").slice(0, 100),
        status: String(latest.status || "unknown").slice(0, 40),
        conclusion: latest.conclusion ? String(latest.conclusion).slice(0, 40) : null,
        updatedAt: latest.updated_at || null,
        url: latest.html_url || null
      } : null,
      failedWorkflows
    };
    if (failedWorkflows.length) report.errors.push("WORKFLOW_FAILURES_" + failedWorkflows.length);
  } catch (error) {
    report.checks.workflows = { status: "error", totalCount: null, latest: null };
    report.errors.push(String(error?.code || "WORKFLOW_CHECK_FAILED").slice(0, 100));
  }

  if (report.errors.length) report.status = "degraded";
  report.durationMs = Date.now() - startedAt;
  if (typeof persist === "function") {
    try { await persist(report); }
    catch (error) {
      report.status = "degraded";
      report.errors.push(String(error?.code || "GUARDIAN_PERSIST_FAILED").slice(0, 100));
    }
  }
  return report;
}

export function formatGuardianReport(report) {
  const mark = status => status === "ok" ? "🟢" : status === "error" ? "🔴" : "⚪";
  const github = report.checks?.github || {};
  const workspace = report.checks?.workspace || {};
  const workflows = report.checks?.workflows || {};
  const latest = workflows.latest;
  const lines = [
    "🛡 گزارش Guardian — SYNORA",
    "وضعیت کلی: " + (report.status === "healthy" ? "سالم" : "نیازمند بررسی"),
    "زمان بررسی: " + new Date(report.checkedAt).toISOString(),
    "",
    mark(github.status) + " GitHub: " + (github.status === "ok" ? "متصل · شاخه پیش‌فرض " + github.defaultBranch : "ناموفق"),
    mark(workspace.status) + " Workspace: " + (workspace.status === "ok" ? workspace.projectCount + " پروژه خوانده شد" : "خواندن ناموفق"),
    mark(workflows.status) + " GitHub Actions: " + (workflows.status === "ok" ? workflows.totalCount + " اجرای ثبت‌شده" : "دریافت ناموفق")
  ];
  if (latest) lines.push("آخرین Workflow: " + latest.name + " · " + latest.status + (latest.conclusion ? " / " + latest.conclusion : "") + (latest.updatedAt ? " · " + latest.updatedAt : ""));
  if (workflows.failedWorkflows?.length) {
    lines.push("Workflowهای دارای آخرین اجرای ناموفق:");
    for (const item of workflows.failedWorkflows) lines.push("• " + item.name + " — " + item.conclusion + (item.updatedAt ? " · " + item.updatedAt : ""));
  }
  if (report.errors?.length) lines.push("", "خطاها:", ...report.errors.map(error => "• " + error));
  lines.push("", "مدت بررسی: " + report.durationMs + "ms");
  return lines.join("\n");
}

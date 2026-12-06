const REPOSITORY = "saeidsalimibh38-prog/SYNORA";

function tokenFrom(env) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    const error = new Error("GITHUB_GUARDIAN_NOT_CONFIGURED");
    error.code = "GITHUB_GUARDIAN_NOT_CONFIGURED";
    throw error;
  }
  return token.trim();
}

async function githubGet(env, path) {
  const response = await fetch("https://api.github.com/repos/" + REPOSITORY + path, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: "Bearer " + tokenFrom(env),
      "user-agent": "SYNORA-Project-Guardian",
      "x-github-api-version": "2022-11-28"
    },
    signal: AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("GITHUB_GUARDIAN_HTTP_" + response.status);
    error.code = response.status === 401 || response.status === 403
      ? "GITHUB_GUARDIAN_PERMISSION_DENIED"
      : response.status === 404 ? "GITHUB_GUARDIAN_NOT_FOUND" : "GITHUB_GUARDIAN_REQUEST_FAILED";
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function fetchGuardianIssue(env, issueNumber) {
  const number = Number(issueNumber);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("GITHUB_GUARDIAN_INVALID_ISSUE");
  const issue = await githubGet(env, "/issues/" + number);
  if (Number(issue.number) !== number || typeof issue.html_url !== "string") {
    throw new Error("GITHUB_GUARDIAN_INVALID_ISSUE_RESPONSE");
  }
  return {
    number,
    title: String(issue.title || "").slice(0, 180),
    state: issue.state === "closed" ? "closed" : "open",
    updatedAt: String(issue.updated_at || ""),
    comments: Math.max(0, Number(issue.comments) || 0),
    url: issue.html_url
  };
}

export async function fetchGuardianWorkflowRuns(env) {
  const data = await githubGet(env, "/actions/runs?per_page=25");
  if (!Array.isArray(data.workflow_runs)) throw new Error("GITHUB_GUARDIAN_INVALID_RUNS_RESPONSE");
  return data.workflow_runs.slice(0, 25).map(run => ({
    id: String(run.id || ""),
    name: String(run.name || run.display_title || "GitHub Actions").slice(0, 120),
    branch: String(run.head_branch || "").slice(0, 120),
    status: String(run.status || "unknown").slice(0, 40),
    conclusion: run.conclusion ? String(run.conclusion).slice(0, 40) : null,
    createdAt: String(run.created_at || ""),
    updatedAt: String(run.updated_at || ""),
    url: String(run.html_url || "")
  })).filter(run => /^\d+$/.test(run.id) && run.url);
}

export function buildGuardianEvents(previous, current) {
  if (!previous || typeof previous !== "object") return [];
  const events = [];
  const oldIssues = previous.issues && typeof previous.issues === "object" ? previous.issues : {};
  const oldRuns = previous.runs && typeof previous.runs === "object" ? previous.runs : {};

  for (const [number, issue] of Object.entries(current.issues || {})) {
    const old = oldIssues[number];
    if (!old || !issue) continue;
    if (old.state !== issue.state) {
      events.push({
        id: "issue-" + number + "-" + issue.state + "-" + issue.updatedAt,
        type: "issue_state",
        title: issue.title,
        detail: issue.state === "closed" ? "پروژه در GitHub بسته شد." : "پروژه در GitHub دوباره باز شد.",
        url: issue.url
      });
    } else if (old.updatedAt && issue.updatedAt && old.updatedAt !== issue.updatedAt
      && Number(issue.comments) > Number(old.comments)) {
      events.push({
        id: "issue-activity-" + number + "-" + issue.updatedAt,
        type: "issue_activity",
        title: issue.title,
        detail: "فعالیت یا Comment تازه‌ای در پروژه ثبت شده است.",
        url: issue.url
      });
    }
  }

  for (const [id, run] of Object.entries(current.runs || {})) {
    const old = oldRuns[id];
    if (!run || run.status !== "completed") continue;
    const newlyCompleted = old && old.status !== "completed";
    const newlyObserved = !old && Date.parse(run.createdAt) > Number(previous.checkedAt || 0);
    if (!newlyCompleted && !newlyObserved) continue;
    if (["failure", "timed_out", "action_required", "startup_failure"].includes(run.conclusion)) {
      events.push({
        id: "run-" + id + "-" + run.conclusion,
        type: "workflow_failure",
        title: run.name,
        detail: "اجرای GitHub Actions با نتیجه «" + run.conclusion + "» تمام شد.",
        url: run.url,
        branch: run.branch
      });
    } else if (run.conclusion === "cancelled") {
      events.push({
        id: "run-" + id + "-cancelled",
        type: "workflow_cancelled",
        title: run.name,
        detail: "اجرای GitHub Actions لغو شد؛ این وضعیت به‌عنوان شکست Build ثبت نشده است.",
        url: run.url,
        branch: run.branch
      });
    } else if (run.conclusion === "success") {
      events.push({
        id: "run-" + id + "-success",
        type: "workflow_success",
        title: run.name,
        detail: "اجرای GitHub Actions با موفقیت تمام شد.",
        url: run.url,
        branch: run.branch
      });
    }
  }
  return events.slice(0, 30);
}

import test from "node:test";
import assert from "node:assert/strict";
import { planRequest, resolveProjectForRequest, buildExecutionWorkflow } from "../src/orchestrator.js";

const providers = [
  { id: "manus", available: true, capabilities: ["project.build", "code.execute", "files.create", "media.generate", "task.track"] },
  { id: "gemini", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "groq", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "openrouter", available: true, capabilities: ["text.generate", "document.analyze"] },
  { id: "deepseek", available: false, capabilities: [] },
  { id: "grok", available: false, capabilities: [] },
  { id: "chatgpt", available: false, capabilities: [] }
];


test("Android build plans declare APK and source outputs with asynchronous agent delivery", () => {
  const plan = planRequest({ text: "یک اپ اندروید بساز و فایل APK بده", providers });
  assert.equal(plan.version, 3);
  assert.deepEqual(plan.expectedOutputs, ["android_apk", "source_project"]);
  assert.equal(plan.execution.mode, "agent_execution");
  assert.equal(plan.execution.provider_id, "manus");
  assert.equal(plan.execution.completion, "asynchronous");
  assert.equal(plan.execution.requires_user_approval, false);
  assert.equal(plan.execution.delivery, "telegram_message_and_available_attachments");
  assert.ok(plan.execution.quality_checks.includes("verify_requested_artifact"));
});

test("media plans identify the requested file type and validation checks", () => {
  const imagePlan = planRequest({ text: "یک تصویر بساز", providers });
  const videoPlan = planRequest({ text: "یک ویدئو کوتاه بساز", providers });
  assert.deepEqual(imagePlan.expectedOutputs, ["image_file"]);
  assert.deepEqual(videoPlan.expectedOutputs, ["video_file"]);
  assert.ok(imagePlan.execution.quality_checks.includes("validate_file_type_and_size"));
});

test("GitHub review plans explicitly require approval before execution", () => {
  const plan = planRequest({ text: "یک اپ بساز", explicitBridge: true, providers });
  assert.equal(plan.execution.mode, "github_review");
  assert.equal(plan.execution.requires_user_approval, true);
  assert.equal(plan.execution.delivery, "github_issue_with_telegram_status");
  assert.ok(plan.execution.quality_checks.includes("require_explicit_approval_before_execution"));
});

test("direct text answers declare synchronous Telegram delivery", () => {
  const plan = planRequest({ text: "سلام", providers });
  assert.equal(plan.execution.mode, "direct_response");
  assert.equal(plan.execution.completion, "synchronous");
  assert.equal(plan.execution.delivery, "telegram_message");
  assert.deepEqual(plan.expectedOutputs, ["text_response"]);
});

test("general questions use a configured text model instead of consuming agent tasks", () => {
  const plan = planRequest({ text: "این موضوع را برایم توضیح بده", providers });
  assert.equal(plan.intent, "knowledge");
  assert.equal(plan.route, "gemini");
});

test("Groq can be selected as an explicit text-model preference", () => {
  const plan = planRequest({ text: "سلام", selectedProvider: "groq", providers });
  assert.equal(plan.route, "groq");
  assert.equal(plan.provider, "groq");
});

test("technical how-to questions stay on text models even when Manus is manually selected", () => {
  for (const text of [
    "چطور خطای 500 در API را برطرف کنم؟",
    "این کد چرا خطا می‌دهد؟",
    "تفاوت REST و GraphQL چیست؟",
    "برنامه‌نویسی پایتون چطور کار می‌کند؟",
    "Explain how to debug a Node.js API"
  ]) {
    const plan = planRequest({ text, selectedProvider: "manus", providers });
    assert.equal(plan.route, "gemini", text);
    assert.notEqual(plan.intent, "project.build", text);
  }
});

test("explicit app and software delivery requests go to Manus", () => {
  for (const text of [
    "یک اپ اندروید بساز و فایل APK بده",
    "یه اپ موبایل میخوام",
    "برایم یک API با Node بساز",
    "Create a small website for my shop"
  ]) {
    const plan = planRequest({ text, selectedProvider: "gemini", providers });
    assert.equal(plan.intent, "project.build", text);
    assert.equal(plan.route, "manus", text);
  }
});

test("media generation is routed only for actual creation requests", () => {
  assert.equal(planRequest({ text: "یک ویدئو کوتاه بساز", providers }).route, "manus");
  assert.equal(planRequest({ text: "چطور ویدئو بسازم؟", providers }).route, "gemini");
});

test("explicit GitHub bridge always takes precedence", () => {
  const plan = planRequest({ text: "یک اپ بساز", explicitBridge: true, selectedProvider: "gemini", providers });
  assert.equal(plan.route, "github");
  assert.ok(plan.steps.includes("require_explicit_approval"));
});

test("manual text-model preference is honored only for informational requests", () => {
  assert.equal(planRequest({ text: "سلام", selectedProvider: "openrouter", providers }).route, "openrouter");
  assert.equal(planRequest({ text: "یک اپ بساز", selectedProvider: "gemini", providers }).route, "manus");
});

test("missing compatible adapters route to the review inbox, not Manus by default", () => {
  const plan = planRequest({ text: "یک گزارش را خلاصه کن", providers: [] });
  assert.equal(plan.route, "github");
  assert.equal(plan.provider, "github-bridge");
});

const projectA = { id: "project-a", name: "فروشگاه اینترنتی", taskId: "task-a", state: "running" };
const projectB = { id: "project-b", name: "اپ حسابداری", taskId: "task-b", state: "running" };

const linkedProjectAlpha = {
  id: "project-alpha", name: "پروژه آلفا", taskId: "task-alpha", state: "running",
  githubRepo: "example-org/alpha-app", githubBranch: "feature/player"
};
const linkedProjectBeta = {
  id: "project-beta", name: "پروژه بتا", taskId: "task-beta", state: "running",
  githubRepo: "example-org/beta-service", githubBranch: "main"
};

test("same repository and branch can route independently by configured project path", () => {
  const mobile = {
    id: "project-mobile", name: "Mobile app", taskId: "task-mobile", state: "running",
    githubRepo: "example-org/monorepo", githubBranch: "main", githubPath: "apps/mobile"
  };
  const web = {
    id: "project-web", name: "Web app", taskId: "task-web", state: "running",
    githubRepo: "example-org/monorepo", githubBranch: "main", githubPath: "apps/web"
  };
  const result = resolveProjectForRequest({
    text: "ادامه کار در https://github.com/example-org/monorepo/tree/main/apps/mobile/src",
    projects: [web, mobile]
  });
  assert.equal(result.project.id, "project-mobile");
  assert.equal(result.mode, "continue");
});

test("a GitHub path outside a project's configured root is blocked", () => {
  const project = {
    id: "project-mobile", name: "Mobile app", taskId: "task-mobile", state: "running",
    githubRepo: "example-org/monorepo", githubBranch: "main", githubPath: "apps/mobile"
  };
  const result = resolveProjectForRequest({
    text: "ادامه کار در https://github.com/example-org/monorepo/tree/main/apps/web/src",
    projects: [project]
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "blocked");
  assert.equal(result.reason, "github_reference_unbound");
});

test("duplicate repository branch and path mappings remain blocked", () => {
  const project = {
    id: "project-mobile", name: "Mobile app", taskId: "task-mobile", state: "running",
    githubRepo: "example-org/monorepo", githubBranch: "main", githubPath: "apps/mobile"
  };
  const duplicate = { ...project, id: "project-mobile-copy" };
  const result = resolveProjectForRequest({
    text: "ادامه کار در https://github.com/example-org/monorepo/tree/main/apps/mobile/src",
    projects: [project, duplicate]
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "blocked");
});

test("GitHub repository and branch references resolve the matching project among many projects", () => {
  const result = resolveProjectForRequest({
    text: "ادامه توسعه در https://github.com/example-org/alpha-app/tree/feature/player/app/src",
    projects: [projectA, linkedProjectBeta, linkedProjectAlpha],
    activeProject: projectA
  });
  assert.equal(result.project.id, "project-alpha");
  assert.equal(result.mode, "continue");
  assert.equal(result.reason, "github_repository_reference");
  assert.equal(result.project.continuationArmed, true);
});

test("the same repository can have separately linked projects on different branches", () => {
  const anotherBranchProject = {
    id: "project-alpha-main", name: "نسخه اصلی آلفا", taskId: "task-alpha-main", state: "running",
    githubRepo: "example-org/alpha-app", githubBranch: "main"
  };
  const result = resolveProjectForRequest({
    text: "ادامه کار در https://github.com/example-org/alpha-app/tree/main",
    projects: [linkedProjectAlpha, anotherBranchProject]
  });
  assert.equal(result.project.id, "project-alpha-main");
  assert.equal(result.mode, "continue");
});

test("a GitHub branch mismatch is blocked instead of creating a replacement project", () => {
  const result = resolveProjectForRequest({
    text: "ادامه کار در https://github.com/example-org/alpha-app/tree/release",
    projects: [linkedProjectAlpha],
    activeProject: linkedProjectAlpha
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "blocked");
  assert.equal(result.reason, "github_reference_unbound");
});

test("an unknown GitHub repository is blocked instead of creating a new project", () => {
  const result = resolveProjectForRequest({
    text: "در https://github.com/example-org/unknown/tree/main ادامه بده",
    projects: [linkedProjectAlpha, linkedProjectBeta]
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "blocked");
});

test("ambiguous GitHub project mappings are blocked rather than choosing arbitrarily", () => {
  const duplicateMapping = { ...linkedProjectAlpha, id: "project-alpha-duplicate" };
  const result = resolveProjectForRequest({
    text: "ادامه کار در https://github.com/example-org/alpha-app/tree/feature/player",
    projects: [linkedProjectAlpha, duplicateMapping]
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "blocked");
});

test("explicit continuation automatically uses the active project", () => {
  const result = resolveProjectForRequest({
    text: "ادامه همین پروژه، بخش ورود کاربران را اضافه کن",
    projects: [projectA, projectB],
    activeProject: projectA
  });
  assert.equal(result.project.id, projectA.id);
  assert.equal(result.mode, "continue");
});

test("a named project is selected automatically even when another project is active", () => {
  const result = resolveProjectForRequest({
    text: "روی پروژه اپ حسابداری ادامه بده",
    projects: [projectA, projectB],
    activeProject: projectA
  });
  assert.equal(result.project.id, projectB.id);
  assert.equal(result.mode, "continue");
});

test("an independent new group request never continues the active Manus task", () => {
  const result = resolveProjectForRequest({
    text: "یک وب‌سایت رزرو نوبت برایم بساز",
    projects: [projectA, projectB],
    activeProject: projectA
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "new");
});

test("an empty project explicitly opened in the UI receives its first request", () => {
  const empty = { id: "empty", name: "پروژه جدید", taskId: null, state: "new" };
  const result = resolveProjectForRequest({ text: "یک اپ موبایل بساز", projects: [empty], activeProject: empty });
  assert.equal(result.project.id, "empty");
  assert.equal(result.mode, "start");
});


test("continue button arms the selected project even when the next request has no continuation wording", () => {
  const selected = { ...projectB, continuationArmed: true };
  const result = resolveProjectForRequest({
    text: "صفحه تنظیمات را هم اضافه کن",
    projects: [projectA, selected],
    activeProject: selected
  });
  assert.equal(result.project.id, projectB.id);
  assert.equal(result.mode, "continue");
  assert.equal(result.reason, "continue_button_selected");
});

test("an armed continuation flag is not inferred from another project's active state", () => {
  const result = resolveProjectForRequest({
    text: "یک اپ تازه بساز",
    projects: [projectA, projectB],
    activeProject: projectA
  });
  assert.equal(result.project, null);
  assert.equal(result.mode, "new");
});


test("continue button pins any project to its own provider, including text-model projects", () => {
  for (const provider of ["manus", "gemini", "openrouter"]) {
    const project = { id: "p-" + provider, name: "پروژه " + provider, taskId: provider === "manus" ? "task-1" : null, provider, state: "running", continuationArmed: true };
    const result = resolveProjectForRequest({ text: "فقط پیام را دریافت کن", projects: [project], activeProject: project });
    assert.equal(result.project.id, project.id);
    assert.equal(result.mode, "continue");
    assert.equal(result.reason, "continue_button_selected");
  }
});


test("armed continuation resolves for Gemini and OpenRouter projects without Manus task IDs", () => {
  for (const provider of ["gemini", "openrouter"]) {
    const project = { id: "p-" + provider, name: "project " + provider, taskId: null, provider, state: "running", continuationArmed: true };
    const result = resolveProjectForRequest({ text: "فقط پیام را دریافت کن", projects: [project], activeProject: project });
    assert.equal(result.project.id, project.id);
    assert.equal(result.mode, "continue");
    assert.equal(result.reason, "continue_button_selected");
  }
});

test("an explicitly selected GitHub-linked project can receive its first Manus request", () => {
  const project = { id: "github-project", name: "پروژه متصل", githubIssueNumber: 145, taskId: null, provider: null, state: "new", continuationArmed: true };
  const result = resolveProjectForRequest({
    text: "یک اپ جدید برای این پروژه بساز",
    projects: [project],
    activeProject: project
  });
  assert.equal(result.project.id, project.id);
  assert.equal(result.mode, "start");
  assert.equal(result.reason, "explicitly_opened_empty_project");
});

test("execution workflow decomposes project builds into durable manager stages", () => {
  const workflow = buildExecutionWorkflow({
    intent: "project.build", route: "manus",
    expectedOutputs: ["android_apk", "source_project"]
  });
  assert.equal(workflow.version, 1);
  assert.equal(workflow.status, "planned");
  assert.deepEqual(workflow.steps.map(step => step.id), ["analyze", "prepare", "execute", "verify", "deliver"]);
  assert.equal(workflow.steps[2].executor, "manus");
  assert.deepEqual(workflow.expectedOutputs, ["android_apk", "source_project"]);
});

test("GitHub workflow includes a human approval gate before execution", () => {
  const workflow = buildExecutionWorkflow({ intent: "project.build", route: "github" });
  assert.deepEqual(workflow.steps.map(step => step.id), ["analyze", "review", "approval", "execute", "verify", "deliver"]);
  assert.equal(workflow.steps[2].status, "waiting");
  assert.equal(workflow.steps[3].executor, "github");
});

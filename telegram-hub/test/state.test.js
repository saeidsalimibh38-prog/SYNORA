import test from "node:test";
import assert from "node:assert/strict";
import { HubState } from "../src/state.js";

class MemoryStorage {
  constructor() { this.data = new Map(); }
  async get(key) { return this.data.get(key); }
  async put(key, value) { this.data.set(key, value); }
  async delete(key) { this.data.delete(key); }
  async list({ prefix = "", limit = Infinity, startAfter } = {}) {
    const entries = [...this.data.entries()]
      .filter(([key]) => key.startsWith(prefix) && (!startAfter || key > startAfter))
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, limit);
    return new Map(entries);
  }
  async transaction(callback) {
    // A single-threaded transaction mock is sufficient for these contract tests.
    return callback(this);
  }
}

test("intake creates one durable job for a Telegram update", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const input = {
    updateId: 12345,
    chatId: -100123,
    ownerId: 777,
    text: "Build a small calculator app"
  };

  const first = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input)
  }));
  const firstBody = await first.json();

  assert.equal(first.status, 200);
  assert.equal(firstBody.ok, true);
  assert.equal(firstBody.duplicate, false);
  assert.equal(firstBody.job.state, "received");
  assert.equal(firstBody.job.text, input.text);

  const second = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input)
  }));
  const secondBody = await second.json();

  assert.equal(second.status, 200);
  assert.equal(secondBody.duplicate, true);
  assert.equal(secondBody.job.id, firstBody.job.id);
  assert.equal([...storage.data.keys()].filter(key => key.startsWith("job:")).length, 1);
});

test("owner-scoped job listing scans beyond the newest 20 jobs", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  for (let index = 0; index < 27; index++) {
    const job = {
      id: "job-" + String(index).padStart(3, "0"),
      chatId: "-1001",
      ownerId: "42",
      text: index === 0 ? "Create SYNORA_SELF_CORRECTION_LIVE_TEST.zip" : "Unrelated task " + index,
      createdAt: index
    };
    storage.data.set("job:" + job.id, job);
  }
  storage.data.set("job:foreign-owner", {
    id: "foreign-owner", chatId: "-1001", ownerId: "other",
    text: "Create SYNORA_SELF_CORRECTION_LIVE_TEST.zip", createdAt: 999
  });
  const response = await hub.fetch(new Request("https://hub-state/jobs?chatId=-1001&ownerId=42"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.scannedAll, true);
  assert.equal(body.jobs.length, 27);
  assert.equal(body.jobs[0].id, "job-026");
  assert.equal(body.jobs.some(job => job.id === "job-000"), true);
  assert.equal(body.jobs.some(job => job.id === "foreign-owner"), false);
});

test("owner-scoped source search filters by exact artifact filename across all pages", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  for (let index = 0; index < 27; index++) {
    storage.data.set("job:job-" + String(index).padStart(3, "0"), {
      id: "job-" + String(index).padStart(3, "0"),
      chatId: "-1001", ownerId: "42",
      text: index === 0 ? "Create SYNORA_SELF_CORRECTION_LIVE_TEST.zip" : "Unrelated task " + index,
      createdAt: index
    });
  }
  storage.data.set("job:foreign", {
    id: "foreign", chatId: "-1001", ownerId: "other",
    text: "Create SYNORA_SELF_CORRECTION_LIVE_TEST.zip", createdAt: 999
  });
  const response = await hub.fetch(new Request(
    "https://hub-state/jobs?chatId=-1001&ownerId=42&filename=SYNORA_SELF_CORRECTION_LIVE_TEST.zip"
  ));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].id, "job-000");
  assert.equal(body.jobs[0].text.includes("SYNORA_SELF_CORRECTION_LIVE_TEST.zip"), true);
});

test("artifact lookup matches exact delivered filename when intake text omits it", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const job = {
    id: "22222222-2222-4222-8222-222222222222", chatId: "-1001", ownerId: "42",
    text: "Run the live Self-Correction Engine test",
    state: "completed", provider: "manus", taskId: "manus-task-receipt-match",
    createdAt: Date.now()
  };
  storage.data.set("job:" + job.id, job);
  storage.data.set("delivery:manus:" + job.taskId + ":artifact", {
    state: "done",
    receipt: { kind: "document", fileName: "SYNORA_SELF_CORRECTION_LIVE_TEST.zip", messageId: 9001 }
  });

  const list = await hub.fetch(new Request(
    "https://hub-state/jobs?chatId=-1001&ownerId=42&filename=SYNORA_SELF_CORRECTION_LIVE_TEST.zip"
  ));
  const listBody = await list.json();
  assert.equal(listBody.jobs.length, 1);
  assert.equal(listBody.jobs[0].id, job.id);

  const ledger = await hub.fetch(new Request(
    "https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42&filename=SYNORA_SELF_CORRECTION_LIVE_TEST.zip"
  ));
  assert.equal(ledger.status, 200);
  assert.equal((await ledger.json()).ledger.originalRequest, job.text);
});

test("artifact lookup rejects a different delivered filename when intake text omits it", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const job = {
    id: "33333333-3333-4333-8333-333333333333", chatId: "-1001", ownerId: "42",
    text: "Run the live Self-Correction Engine test",
    state: "completed", provider: "manus", taskId: "manus-task-wrong-receipt",
    createdAt: Date.now()
  };
  storage.data.set("job:" + job.id, job);
  storage.data.set("delivery:manus:" + job.taskId + ":artifact", {
    state: "done",
    receipt: { kind: "document", fileName: "SYNORA_LIVE_ENGINE_TEST.zip", messageId: 9002 }
  });

  const list = await hub.fetch(new Request(
    "https://hub-state/jobs?chatId=-1001&ownerId=42&filename=SYNORA_SELF_CORRECTION_LIVE_TEST.zip"
  ));
  assert.equal((await list.json()).jobs.length, 0);

  const ledger = await hub.fetch(new Request(
    "https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42&filename=SYNORA_SELF_CORRECTION_LIVE_TEST.zip"
  ));
  assert.equal(ledger.status, 409);
  assert.equal((await ledger.json()).error, "artifact_request_mismatch");
});

test("ledger exposes the original request and refuses a mismatched requested artifact", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const job = {
    id: "11111111-1111-4111-8111-111111111111",
    chatId: "-1001", ownerId: "42",
    text: "Create SYNORA_LIVE_ENGINE_TEST.zip",
    state: "completed", provider: "manus", taskId: "manus_task_1",
    createdAt: Date.now(), plan: { execution: { workflow: { steps: [] } } }
  };
  storage.data.set("job:" + job.id, job);
  const base = "https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42";
  const valid = await hub.fetch(new Request(base + "&filename=SYNORA_LIVE_ENGINE_TEST.zip"));
  const validBody = await valid.json();
  assert.equal(valid.status, 200);
  assert.equal(validBody.ledger.originalRequest, job.text);
  assert.equal(validBody.ledger.requestedFilename, "SYNORA_LIVE_ENGINE_TEST.zip");

  const mismatch = await hub.fetch(new Request(base + "&filename=SYNORA-LIVE_ENGINE_TEST.zip"));
  const mismatchBody = await mismatch.json();
  assert.equal(mismatch.status, 409);
  assert.equal(mismatchBody.error, "artifact_request_mismatch");
});

test("job can be retrieved by its ID", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const created = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 7, chatId: -1001, ownerId: 42, text: "Summarize a document" })
  }));
  const job = (await created.json()).job;

  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.job.id, job.id);
  assert.equal(body.job.state, "received");
});

test("invalid intake is rejected without creating a job", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const response = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: "bad", chatId: -1001, ownerId: 42, text: "hello" })
  }));

  assert.equal(response.status, 400);
  assert.equal([...storage.data.keys()].filter(key => key.startsWith("job:")).length, 0);
});


test("dispatch claim is atomic and only acquired once", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 99, chatId: -1001, ownerId: 42, text: "Create a project" })
  }));
  const job = (await intake.json()).job;
  const claimRequest = () => new Request("https://hub-state/jobs/" + job.id + "/claim", { method: "POST" });
  const first = await (await hub.fetch(claimRequest())).json();
  const second = await (await hub.fetch(claimRequest())).json();
  assert.equal(first.acquired, true);
  assert.equal(second.acquired, false);
  assert.equal(second.job.dispatchState, "dispatching");
});

test("dispatch result is persisted and readable", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 100, chatId: -1001, ownerId: 42, text: "Create a project" })
  }));
  const job = (await intake.json()).job;
  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "manus_task_123", taskUrl: "https://manus.im/app/manus_task_123" })
  }));
  const saved = await response.json();
  assert.equal(saved.job.state, "running");
  assert.equal(saved.job.dispatchState, "submitted");
  assert.equal(saved.job.taskId, "manus_task_123");
});


test("dispatch registers a reverse lookup from Manus task ID to SYNORA job", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 101, chatId: -5338351363, ownerId: 5777213371, text: "Make a test app" })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "manus_task_callback_1", taskUrl: "https://manus.im/app/manus_task_callback_1" })
  }));
  const lookup = await hub.fetch(new Request("https://hub-state/tasks/manus_task_callback_1"));
  const body = await lookup.json();
  assert.equal(lookup.status, 200);
  assert.equal(body.job.id, job.id);
  assert.equal(body.job.chatId, "-5338351363");
});

test("long-running Manus stop-event locks remain claimed for the full processing lease", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const claim = () => hub.fetch(new Request("https://hub-state/events/manus-task-stop-task-1/claim", { method: "POST" }));

  storage.data.set("event:manus-task-stop-task-1", {
    state: "processing", claimedAt: Date.now() - 14 * 60 * 1000
  });
  const active = await (await claim()).json();
  assert.equal(active.acquired, false);

  storage.data.set("event:manus-task-stop-task-1", {
    state: "processing", claimedAt: Date.now() - 16 * 60 * 1000
  });
  const expired = await (await claim()).json();
  assert.equal(expired.acquired, true);
});

test("webhook event claim is idempotent and can be marked delivered", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const claim = () => hub.fetch(new Request("https://hub-state/events/event-123/claim", { method: "POST" }));
  const first = await (await claim()).json();
  const second = await (await claim()).json();
  assert.equal(first.acquired, true);
  assert.equal(second.acquired, false);
  await hub.fetch(new Request("https://hub-state/events/event-123/done", { method: "POST" }));
  const third = await (await claim()).json();
  assert.equal(third.acquired, false);
  assert.equal(third.done, true);
});

test("completion webhook state persists final text and generated attachments", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 102, chatId: -5338351363, ownerId: 5777213371, text: "Create a report",
      plan: { execution: { workflow: {
        version: 1, status: "running", currentStepId: "execute",
        steps: [
          { id: "execute", order: 1, status: "running" },
          { id: "verify", order: 2, status: "planned" },
          { id: "deliver", order: 3, status: "planned" }
        ]
      } } }
    })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "manus_task_done", taskUrl: "https://manus.im/app/manus_task_done" })
  }));
  const completed = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/completion", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      eventId: "event-done-1",
      message: "Report created successfully.",
      attachments: [{ file_name: "report.pdf", url: "https://files.example/report.pdf", size_bytes: 1234 }]
    })
  }));
  const result = (await completed.json()).job;
  assert.equal(result.state, "verifying");
  assert.equal(result.finishedAt, null);
  assert.equal(result.resultMessage, "Report created successfully.");
  assert.equal(result.attachments[0].file_name, "report.pdf");
  assert.equal(result.plan.execution.workflow.steps[0].status, "completed");
  assert.equal(result.plan.execution.workflow.currentStepId, "verify");
  assert.equal(result.plan.execution.workflow.status, "running");
  assert.equal(result.lifecycle.some(item =>
    item.type === "execution_step" && item.stepId === "execute" && item.status === "completed"), true);

  const verified = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/verification", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      status: "passed", checkedAt: Date.now(), checks: { artifactReviewed: true },
      warnings: [], expectedArtifacts: true, receivedArtifacts: 1, validatedArtifacts: 1
    })
  }));
  const finalJob = (await verified.json()).job;
  assert.equal(finalJob.state, "completed");
  assert.ok(finalJob.finishedAt);
});

test("ask webhook state records a waiting prompt and suggested options", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 103, chatId: -5338351363, ownerId: 5777213371, text: "Prepare a proposal" })
  }));
  const job = (await intake.json()).job;
  const waiting = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/waiting", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "Which format should I use?", options: ["PDF", "DOCX"] })
  }));
  const result = (await waiting.json()).job;
  assert.equal(result.state, "waiting");
  assert.deepEqual(result.questionOptions, ["PDF", "DOCX"]);
});


test("GitHub bridge issue is persisted on the SYNORA job", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 104, chatId: -5338351363, ownerId: 5777213371, text: "Build an app" })
  }));
  const job = (await intake.json()).job;
  const bridged = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/bridge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ issueNumber: 456, issueUrl: "https://github.com/saeidsalimibh38-prog/SYNORA/issues/456" })
  }));
  const result = (await bridged.json()).job;
  assert.equal(result.state, "waiting_review");
  assert.equal(result.dispatchState, "bridged");
  assert.equal(result.githubIssueNumber, 456);
  assert.equal(result.githubIssueUrl, "https://github.com/saeidsalimibh38-prog/SYNORA/issues/456");
});


test("projects are isolated by owner and can be selected as active", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const create = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-5338351363", ownerId: "5777213371", name: "Calculator app" })
  }));
  const project = (await create.json()).project;
  assert.equal(create.status, 200);
  const active = await hub.fetch(new Request("https://hub-state/projects/active?chatId=-5338351363&ownerId=5777213371"));
  assert.equal((await active.json()).project.id, project.id);
  const forbidden = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/select", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-5338351363", ownerId: "other-user" })
  }));
  assert.equal(forbidden.status, 403);
});

test("Workspace selection links one canonical project per owner and reuses it idempotently", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const select = (ownerId, extra = {}) => hub.fetch(new Request("https://hub-state/projects/workspace/select", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chatId: "-5338351363", ownerId, projectId: "calculator", name: "Calculator experiment",
      repository: "attacker/other", branch: "main", path: "../../unsafe", ...extra
    })
  }));
  const firstResponse = await select("5777213371");
  const first = await firstResponse.json();
  assert.equal(firstResponse.status, 200);
  assert.equal(first.ok, true);
  assert.equal(first.reused, false);
  assert.equal(first.project.workspaceRepo, "saeidsalimibh38-prog/SYNORA");
  assert.equal(first.project.workspaceBranch, "synora-workspace");
  assert.equal(first.project.workspaceProjectId, "calculator");
  assert.equal(first.project.workspacePath, "experiments/calculator/");
  assert.equal(first.project.continuationArmed, true);

  const second = await (await select("5777213371", { name: "Calculator experiment updated" })).json();
  assert.equal(second.reused, true);
  assert.equal(second.project.id, first.project.id);
  assert.equal(second.project.name, "Calculator experiment updated");

  const otherOwner = await (await select("another-owner")).json();
  assert.notEqual(otherOwner.project.id, first.project.id);
  const projects = await (await hub.fetch(new Request("https://hub-state/projects?chatId=-5338351363&ownerId=5777213371"))).json();
  assert.equal(projects.projects.length, 1);
});

test("Workspace selection rejects invalid slugs and missing owner identity", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const invalid = await hub.fetch(new Request("https://hub-state/projects/workspace/select", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", projectId: "../calculator", name: "Invalid" })
  }));
  assert.equal(invalid.status, 400);
  const missingOwner = await hub.fetch(new Request("https://hub-state/projects/workspace/select", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", projectId: "calculator", name: "Calculator" })
  }));
  assert.equal(missingOwner.status, 400);
});

test("follow-up jobs reuse the active Manus task and update task callback correlation", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const createProject = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-5338351363", ownerId: "5777213371", name: "Persistent project" })
  }));
  const project = (await createProject.json()).project;
  const firstIntake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 9001, chatId: "-5338351363", ownerId: "5777213371", text: "Create the app" })
  }));
  const firstJob = (await firstIntake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + firstJob.id + "/dispatch", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "persistent_task", taskUrl: "https://manus.im/app/persistent_task", projectId: project.id, projectName: firstJob.text })
  }));
  const secondIntake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 9002, chatId: "-5338351363", ownerId: "5777213371", text: "Now add dark mode" })
  }));
  const secondJob = (await secondIntake.json()).job;
  storage.data.set("event:manus-task-stop:persistent_task", { state: "done", completedAt: Date.now() });
  const followed = await hub.fetch(new Request("https://hub-state/jobs/" + secondJob.id + "/followup", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectId: project.id })
  }));
  const result = await followed.json();
  assert.equal(result.ok, true);
  assert.equal(result.job.taskId, "persistent_task");
  assert.equal(storage.data.has("event:manus-task-stop:persistent_task"), false);
  assert.equal(result.job.projectId, project.id);
  const lookup = await hub.fetch(new Request("https://hub-state/tasks/persistent_task"));
  assert.equal((await lookup.json()).job.id, secondJob.id);
  const projects = await hub.fetch(new Request("https://hub-state/projects?chatId=-5338351363&ownerId=5777213371"));
  assert.equal((await projects.json()).projects[0].taskId, "persistent_task");
});


test("job progress message ID and text are persisted and can be updated", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 105, chatId: -5338351363, ownerId: 5777213371, text: "Explain APIs" })
  }));
  const job = (await intake.json()).job;
  const first = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/progress", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ statusMessageId: 987, statusText: "Gemini در حال پاسخ‌گویی است..." })
  }));
  assert.equal(first.status, 200);
  const updated = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/progress", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ statusText: "پاسخ دریافت شد." })
  }));
  const saved = (await updated.json()).job;
  assert.equal(saved.statusMessageId, 987);
  assert.equal(saved.statusText, "پاسخ دریافت شد.");
});

test("GitHub return delivery can verify a completed job and record Telegram quality", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 1061, chatId: "-5338351363", ownerId: "5777213371", text: "Build and deliver a project" })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/bridge", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ issueNumber: 789, issueUrl: "https://github.com/saeidsalimibh38-prog/SYNORA/issues/789" })
  }));
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/completion", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ eventId: "github-bridge:789", message: "Finished", provider: "manus", attachments: [{ file_name: "result.zip" }] })
  }));
  const verification = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/verification", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "warning", expectedArtifacts: true, receivedArtifacts: 1, validatedArtifacts: 0, telegramDelivered: 0, warnings: ["File delivery requires review."] })
  }));
  const saved = (await verification.json()).job;
  assert.equal(verification.status, 200);
  assert.equal(saved.state, "completed_with_warnings");
  assert.equal(saved.quality.status, "warning");
  assert.equal(saved.resultMessage, "Finished");
});

test("artifact quality verification is persisted and changes the job outcome", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 106, chatId: -5338351363, ownerId: 5777213371, text: "Build an app and deliver the APK" })
  }));
  const job = (await intake.json()).job;
  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/verification", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      status: "warning",
      expectedArtifacts: true,
      receivedArtifacts: 1,
      validatedArtifacts: 1,
      archiveVerified: true,
      telegramDelivered: 0,
      warnings: ["Telegram delivery was not confirmed."]
    })
  }));
  const saved = (await response.json()).job;
  assert.equal(response.status, 200);
  assert.equal(saved.state, "completed_with_warnings");
  assert.equal(saved.quality.status, "warning");
  assert.equal(saved.quality.archiveVerified, true);
  assert.equal(saved.quality.telegramDelivered, 0);
});


test("project deletion removes only the workspace record and clears active pointer", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const created = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-5338351363", ownerId: "5777213371", name: "Keep task" })
  }));
  const project = (await created.json()).project;
  await storage.put("project:" + project.id, { ...project, taskId: "keep-this-task" });
  const denied = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/delete", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-5338351363", ownerId: "wrong-owner" })
  }));
  assert.equal(denied.status, 403);
  const deleted = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/delete", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-5338351363", ownerId: "5777213371" })
  }));
  assert.equal((await deleted.json()).deleted, true);
  assert.equal(await storage.get("project:" + project.id), undefined);
  assert.equal(await storage.get("activeProject:-5338351363:5777213371"), undefined);
  assert.equal(await storage.get("task:keep-this-task"), undefined);
});

test("recent jobs are listed only for the matching chat and owner", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 701, chatId: "-5338351363", ownerId: "5777213371", text: "Gemini question" })
  }));
  await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 702, chatId: "-5338351363", ownerId: "other", text: "Private request" })
  }));
  const response = await hub.fetch(new Request("https://hub-state/jobs?chatId=-5338351363&ownerId=5777213371"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].text, "Gemini question");
});


test("job lifecycle timestamps progress and terminal completion are recorded once", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 8101, chatId: "-5338351363", ownerId: "5777213371", text: "Build a test project" })
  }));
  const job = (await intake.json()).job;
  assert.equal(job.lastProgressAt, job.createdAt);
  assert.equal(job.startedAt, null);
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/claim", { method: "POST" }));
  const claimed = (await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json()).job;
  assert.equal(claimed.attemptCount, 1);
  assert.ok(claimed.startedAt >= claimed.createdAt);
  assert.equal(claimed.lifecycle.at(-1).type, "dispatching");
  const completionPayload = { eventId: "unique-completion-8101", message: "Done", attachments: [] };
  const first = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/completion", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(completionPayload)
  }));
  assert.equal((await first.json()).job.state, "verifying");
  const second = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/completion", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...completionPayload, message: "Duplicate" })
  }));
  const duplicate = (await second.json()).job;
  assert.equal(duplicate.duplicateCompletion, true);
  assert.equal(duplicate.resultMessage, "Done");
  assert.equal(duplicate.finishedAt, null);
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/verification", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "passed", checkedAt: Date.now(), checks: {}, warnings: [] })
  }));
  const finalized = (await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json()).job;
  assert.ok(finalized.finishedAt);
  assert.equal(finalized.state, "completed");
});

test("stale jobs endpoint lists only active jobs owned by the requesting chat", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 8102, chatId: "-5338351363", ownerId: "5777213371", text: "Long running task" })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "stale-task-8102" })
  }));
  const stored = await hub.ctx.storage.get("job:" + job.id);
  stored.lastProgressAt = Date.now() - 6 * 60 * 1000;
  await hub.ctx.storage.put("job:" + job.id, stored);
  const response = await hub.fetch(new Request("https://hub-state/jobs/stale?chatId=-5338351363&ownerId=5777213371"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].id, job.id);
  const forbidden = await hub.fetch(new Request("https://hub-state/jobs/stale?chatId=-5338351363&ownerId=someone-else"));
  assert.equal((await forbidden.json()).jobs.length, 0);
});


test("recovery lease is atomic and preserves the existing Manus task without redispatch", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 8201, chatId: "-5338351363", ownerId: "5777213371", text: "Existing task recovery" })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "existing-manus-task-8201" })
  }));
  const stored = await hub.ctx.storage.get("job:" + job.id);
  stored.lastProgressAt = Date.now() - 6 * 60 * 1000;
  await hub.ctx.storage.put("job:" + job.id, stored);
  const claimReq = () => hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/recovery", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "claim" })
  }));
  const results = await Promise.all([claimReq(), claimReq()]).then(items => Promise.all(items.map(x => x.json())));
  assert.equal(results.filter(x => x.acquired).length, 1);
  const claimed = results.find(x => x.acquired).job;
  assert.equal(claimed.taskId, "existing-manus-task-8201");
  assert.equal(claimed.dispatchState, "submitted");
  assert.equal(claimed.state, "running");
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/recovery", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "review", detail: "Manus task state needs manual review" })
  }));
  const final = (await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json()).job;
  assert.equal(final.taskId, "existing-manus-task-8201");
  assert.equal(final.recoveryStatus, "review");
  assert.equal(final.recoveryLeaseUntil, null);
  const secondClaim = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/recovery", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "claim" })
  }));
  assert.equal((await secondClaim.json()).acquired, false);
});


test("safe recovery records waiting and completed outcomes without changing the Manus task ID", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 8301, chatId: "-5338351363", ownerId: "5777213371", text: "Recover an existing task" })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "keep-existing-task-8301" })
  }));
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/recovery", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "waiting", detail: "Awaiting user input" })
  }));
  let current = (await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json()).job;
  assert.equal(current.recoveryStatus, "waiting");
  assert.equal(current.recoveryLeaseUntil, null);
  assert.equal(current.taskId, "keep-existing-task-8301");

  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/recovery", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "completed", detail: "Recovered final result" })
  }));
  current = (await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json()).job;
  assert.equal(current.recoveryStatus, "completed");
  assert.equal(current.recoveryLeaseUntil, null);
  assert.equal(current.taskId, "keep-existing-task-8301");
});


test("stale recovery queue excludes jobs already resolved by recovery", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  for (const [updateId, recoveryStatus] of [[9101, "completed"], [9102, "waiting"], [9103, "review"], [9104, "running"]]) {
    const intake = await hub.fetch(new Request("https://hub-state/intake", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ updateId, chatId: "-5338351363", ownerId: "5777213371", text: "Recovery filter test " + recoveryStatus })
    }));
    const job = (await intake.json()).job;
    await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId: "recovery-filter-" + updateId })
    }));
    const stored = await hub.ctx.storage.get("job:" + job.id);
    stored.recoveryStatus = recoveryStatus;
    stored.lastProgressAt = Date.now() - 6 * 60 * 1000;
    await hub.ctx.storage.put("job:" + job.id, stored);
  }
  const response = await hub.fetch(new Request("https://hub-state/jobs/stale?chatId=-5338351363&ownerId=5777213371"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].taskId, "recovery-filter-9104");
});


test("completed text-provider jobs retain their project link and update project state", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const projectResponse = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", name: "Text project" })
  }));
  const project = (await projectResponse.json()).project;
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 88001, chatId: "-1001", ownerId: "42", text: "Explain APIs" })
  }));
  const job = (await intake.json()).job;
  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/completion", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ eventId: "provider:" + job.id, message: "Answer", provider: "gemini", model: "test-model", projectId: project.id })
  }));
  const inFlight = (await response.json()).job;
  assert.equal(inFlight.state, "verifying");
  const savedDuringVerification = (await (await hub.fetch(new Request("https://hub-state/projects/" + project.id))).json()).project;
  assert.equal(savedDuringVerification.state, "verifying");
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/verification", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "passed", checkedAt: Date.now(), checks: {}, warnings: [] })
  }));
  const completed = (await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json()).job;
  const savedProject = (await (await hub.fetch(new Request("https://hub-state/projects/" + project.id))).json()).project;
  assert.equal(completed.projectId, project.id);
  assert.equal(savedProject.lastJobId, job.id);
  assert.equal(savedProject.state, "completed");
  assert.equal(savedProject.provider, "gemini");
  assert.equal(savedProject.model, "test-model");
});

test("Telegram delivery completion stores a sanitized message and artifact receipt", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const claim = await hub.fetch(new Request("https://hub-state/deliveries/job-1:file:0/claim", { method: "POST" }));
  assert.equal((await claim.json()).acquired, true);
  const done = await hub.fetch(new Request("https://hub-state/deliveries/job-1:file:0/done", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ receipt: {
      messageId: 321, chatId: "-1001", kind: "document",
      fileName: "release.apk", sizeBytes: 2048,
      sha256: "a".repeat(64), mimeType: "application/vnd.android.package-archive",
      messageText: "must not be persisted", botToken: "secret"
    } })
  }));
  const result = await done.json();
  assert.equal(result.state, "done");
  assert.deepEqual(result.receipt, {
    messageId: 321, chatId: "-1001", kind: "document",
    fileName: "release.apk", sizeBytes: 2048,
    sha256: "a".repeat(64), mimeType: "application/vnd.android.package-archive"
  });
  const stored = storage.data.get("delivery:job-1:file:0");
  assert.equal(stored.state, "done");
  assert.equal(stored.receipt.botToken, undefined);
  assert.equal(stored.receipt.messageText, undefined);
  const duplicate = await hub.fetch(new Request("https://hub-state/deliveries/job-1:file:0/claim", { method: "POST" }));
  assert.equal((await duplicate.json()).state, "done");
});

test("expired in-flight Telegram delivery is moved to review, never resent", async () => {
  const storage = new MemoryStorage();
  storage.data.set("delivery:stale-message", { state: "sending", claimedAt: Date.now() - 3 * 60 * 1000 });
  const hub = new HubState({ storage });
  const response = await hub.fetch(new Request("https://hub-state/deliveries/stale-message/claim", { method: "POST" }));
  const result = await response.json();
  assert.equal(result.acquired, false);
  assert.equal(result.state, "review");
  assert.equal(result.stale, true);
  assert.equal(storage.data.get("delivery:stale-message").state, "review");
});

test("canonical Task Ledger stages progress through analysis, preparation, execution, verification, and delivery", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const stageIds = ["analyze", "prepare", "execute", "verify", "deliver"];
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 12347, chatId: -1001, ownerId: 42, text: "Build and deliver a project",
      plan: { execution: { workflow: {
        version: 1, status: "planned", currentStepId: "analyze",
        steps: stageIds.map((id, index) => ({ id, order: index + 1, status: "planned" }))
      } } }
    })
  }));
  const job = (await intake.json()).job;
  let latest;
  for (const id of stageIds) {
    const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/progress", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ executionStep: { id, status: "completed", detail: id + " completed" } })
    }));
    assert.equal(response.status, 200);
    latest = (await response.json()).job;
  }
  assert.deepEqual(latest.plan.execution.workflow.steps.map(step => step.status),
    ["completed", "completed", "completed", "completed", "completed"]);
  assert.equal(latest.plan.execution.workflow.status, "completed");
  assert.equal(latest.plan.execution.workflow.currentStepId, null);
  assert.deepEqual(latest.lifecycle.filter(item => item.type === "execution_step").map(item => item.stepId), stageIds);
});

test("execution step transitions are persisted and reject unknown steps", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 12346, chatId: -1001, ownerId: 42, text: "Build an Android app",
      plan: { execution: { workflow: {
        version: 1, status: "planned", currentStepId: "analyze",
        steps: [
          { id: "analyze", order: 1, status: "planned" },
          { id: "execute", order: 2, status: "planned" }
        ]
      } } }
    })
  }));
  const job = (await intake.json()).job;
  const updated = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/progress", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ executionStep: { id: "analyze", status: "completed", detail: "Intent classified." } })
  }));
  const result = (await updated.json()).job;
  assert.equal(result.plan.execution.workflow.steps[0].status, "completed");
  assert.equal(result.plan.execution.workflow.currentStepId, "execute");
  assert.equal(result.plan.execution.workflow.status, "running");
  assert.equal(result.lifecycle.some(item => item.type === "execution_step" && item.stepId === "analyze"), true);
  const invalid = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/progress", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ executionStep: { id: "missing", status: "completed" } })
  }));
  assert.equal(invalid.status, 404);
});


test("Task Ledger view derives workflow, verification, lifecycle, and delivery receipts from canonical records", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 12348, chatId: "-1001", ownerId: "42", text: "Build and deliver a project",
      plan: { execution: { workflow: {
        version: 1, status: "running", currentStepId: "deliver",
        steps: [{ id: "analyze", order: 1, status: "completed" }, { id: "deliver", order: 2, status: "running" }]
      } } }
    })
  }));
  const job = (await intake.json()).job;
  await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/dispatch", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "ledger-task-123", taskUrl: "https://manus.im/task/ledger-task-123" })
  }));
  const current = await storage.get("job:" + job.id);
  current.quality = { status: "passed", validatedArtifacts: 1, receivedArtifacts: 1, archiveVerified: true };
  await storage.put("job:" + job.id, current);
  storage.data.set("delivery:manus:ledger-task-123:run-1:file:0", {
    state: "done", completedAt: 100, receipt: {
      messageId: 901, chatId: "-1001", kind: "document", fileName: "release.zip",
      sizeBytes: 512, sha256: "b".repeat(64), mimeType: "application/zip"
    }
  });
  storage.data.set("delivery:provider:" + job.id + ":result:part:0", {
    state: "done", completedAt: 101, receipt: {
      messageId: 902, chatId: "-1001", kind: "text", fileName: null,
      sizeBytes: 120, sha256: null, mimeType: "text/plain"
    }
  });
  storage.data.set("delivery:manus:another-task:run-1:file:0", {
    state: "done", completedAt: 99, receipt: { messageId: 999, fileName: "unrelated.zip" }
  });

  const missingOwner = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger"));
  assert.equal(missingOwner.status, 400);
  const forbidden = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=other"));
  assert.equal(forbidden.status, 403);
  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ledger.jobId, job.id);
  assert.equal(body.ledger.taskId, "ledger-task-123");
  assert.equal(body.ledger.workflow.steps.length, 2);
  assert.equal(body.ledger.verification.status, "passed");
  assert.equal(body.ledger.verification.archiveVerified, true);
  assert.equal(body.ledger.quality.status, "passed");
  assert.equal(body.ledger.lifecycle.some(item => item.type === "submitted"), true);
  assert.equal(body.ledger.deliveries.length, 2);
  assert.deepEqual(body.ledger.deliveries.map(item => item.receipt.messageId), [901, 902]);
  assert.equal(JSON.stringify(body.ledger).includes("unrelated.zip"), false);
  assert.equal(Object.keys(storage.data).some(key => key.includes("ledger-view")), false);
});


test("coordinator subtask states persist in the canonical job and enforce dependencies", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const coordinator = {
    version: 1, mode: "planning_only", status: "planned",
    tasks: [
      { id: "analyze", dependencies: [], status: "planned" },
      { id: "design", dependencies: ["analyze"], status: "planned" },
      { id: "review", dependencies: ["analyze"], status: "planned" }
    ]
  };
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 78101, chatId: "-1001", ownerId: "42", text: "Build a project",
      plan: { intent: "project.build", route: "manus", provider: "manus", expectedOutputs: [],
        execution: { workflow: { steps: [] }, coordinator } }
    })
  }));
  const job = (await intake.json()).job;
  const transition = (taskId, status) => hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/coordinator", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, status, chatId: "-1001", ownerId: "42" })
  }));
  const blockedEarly = await transition("design", "running");
  assert.equal(blockedEarly.status, 409);
  assert.equal((await blockedEarly.json()).error, "coordinator_dependencies_unmet");
  assert.equal((await transition("analyze", "running")).status, 200);
  assert.equal((await transition("analyze", "completed")).status, 200);
  assert.equal((await transition("design", "running")).status, 200);
  assert.equal((await transition("review", "running")).status, 200);
  assert.equal((await transition("design", "completed")).status, 200);
  const reviewDone = await transition("review", "completed");
  assert.equal(reviewDone.status, 200);
  const ledger = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42"));
  const body = await ledger.json();
  assert.equal(body.ledger.coordinator.status, "completed");
  assert.ok(body.ledger.coordinator.tasks.every(item => item.status === "completed"));
});

test("coordinator permits a failed optional reviewer to transition from running to skipped", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 78103, chatId: "-1001", ownerId: "42", text: "Build",
      plan: { execution: { coordinator: { status: "planned", tasks: [
        { id: "analyze", dependencies: [], status: "completed" },
        { id: "optional_review", dependencies: ["analyze"], status: "planned" }
      ] } } }
    })
  }));
  const job = (await intake.json()).job;
  const transition = status => hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/coordinator", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "optional_review", status, chatId: "-1001", ownerId: "42" })
  }));
  assert.equal((await transition("running")).status, 200);
  assert.equal((await transition("skipped")).status, 200);
  const ledger = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42"));
  const body = await ledger.json();
  assert.equal(body.ledger.coordinator.tasks.find(item => item.id === "optional_review").status, "skipped");
});

test("coordinator state endpoint rejects cross-owner access and terminal rewrites", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 78102, chatId: "-1001", ownerId: "42", text: "Build",
      plan: { execution: { coordinator: { status: "planned", tasks: [{ id: "one", dependencies: [], status: "planned" }] } } }
    })
  }));
  const job = (await intake.json()).job;
  const request = (ownerId, status) => hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/coordinator", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: "one", status, chatId: "-1001", ownerId })
  }));
  assert.equal((await request("other", "running")).status, 403);
  assert.equal((await request("42", "running")).status, 200);
  assert.equal((await request("42", "completed")).status, 200);
  assert.equal((await request("42", "running")).status, 409);
});


test("quality verification persists deterministic check evidence in the canonical job", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 908, chatId: -1001, ownerId: 42, text: "Build an app" })
  }));
  const job = (await intake.json()).job;
  const response = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/verification", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ status: "warning", checks: { resultTextPresent: true, allArtifactsDelivered: false }, warnings: ["delivery pending"] })
  }));
  const body = await response.json();
  assert.equal(body.job.quality.checks.resultTextPresent, true);
  assert.equal(body.job.quality.checks.allArtifactsDelivered, false);
  assert.equal(body.job.quality.warnings[0], "delivery pending");
});


test("self-correction claims are atomic, bounded, and persisted in the canonical job", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 99201, chatId: "-1001", ownerId: "42", text: "Build a project" })
  }));
  const job = (await intake.json()).job;
  const endpoint = "https://hub-state/jobs/" + job.id + "/correction";
  const post = action => hub.fetch(new Request(endpoint, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action })
  }));
  const first = await (await post("claim")).json();
  assert.equal(first.acquired, true);
  assert.equal(first.correction.attempts, 1);
  assert.equal((await (await post("claim")).json()).acquired, false);
  assert.equal((await post("requested")).status, 200);
  const second = await (await post("claim")).json();
  assert.equal(second.acquired, true);
  assert.equal(second.correction.attempts, 2);
  assert.equal((await post("requested")).status, 200);
  assert.equal((await (await post("claim")).json()).acquired, false);
  const stored = await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json();
  assert.equal(stored.job.selfCorrection.attempts, 2);
  assert.equal(stored.job.selfCorrection.status, "requested");
  const ledgerResponse = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42"));
  const ledger = await ledgerResponse.json();
  assert.equal(ledger.ledger.selfCorrection.attempts, 2);
  assert.equal(ledger.ledger.selfCorrection.status, "requested");
  assert.equal(ledger.ledger.selfCorrection.detail, "");
});


test("self-correction resolves after a passing follow-up and preserves initial versus final quality in Ledger", async () => {
  for (const attemptsToResolve of [1, 2]) {
    const hub = new HubState({ storage: new MemoryStorage() });
    const intake = await hub.fetch(new Request("https://hub-state/intake", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ updateId: 99300 + attemptsToResolve, chatId: "-1001", ownerId: "42", text: "Repair an output" })
    }));
    const job = (await intake.json()).job;
    const endpoint = "https://hub-state/jobs/" + job.id + "/correction";
    const post = (payload) => hub.fetch(new Request(endpoint, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
    }));
    const initialQuality = { status: "warning", checkedAt: 100, checks: { archiveIntegrity: false }, warnings: ["archive missing"] };
    await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/preverification", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(initialQuality)
    }));
    for (let attempt = 1; attempt <= attemptsToResolve; attempt++) {
      const claim = await (await post({ action: "claim" })).json();
      assert.equal(claim.acquired, true);
      assert.equal(claim.correction.attempts, attempt);
      assert.equal((await post({ action: "requested", detail: "repair requested" })).status, 200);
    }
    const resolved = await post({
      action: "resolved",
      quality: { status: "passed", checkedAt: 200 + attemptsToResolve, checks: { archiveIntegrity: true }, warnings: [], expectedArtifacts: true, receivedArtifacts: 1, validatedArtifacts: 1, archiveVerified: true }
    });
    assert.equal(resolved.status, 200);
    const extraClaim = await (await post({ action: "claim" })).json();
    assert.equal(extraClaim.acquired, false);
    const ledgerResponse = await hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/ledger?chatId=-1001&ownerId=42"));
    const ledger = (await ledgerResponse.json()).ledger;
    assert.equal(ledger.selfCorrection.status, "resolved");
    assert.equal(ledger.selfCorrection.attempts, attemptsToResolve);
    assert.equal(ledger.selfCorrection.resolvedAt > 0, true);
    assert.equal(ledger.selfCorrection.finalQuality.status, "passed");
    assert.equal(ledger.selfCorrection.finalQuality.checks.archiveIntegrity, true);
    assert.equal(ledger.preDeliveryQuality.status, "warning");
    assert.equal(ledger.preDeliveryQuality.checks.archiveIntegrity, false);
  }
});

test("self-correction cannot resolve without a pending correction and passing quality", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 99303, chatId: "-1001", ownerId: "42", text: "Repair an output" })
  }));
  const job = (await intake.json()).job;
  const endpoint = "https://hub-state/jobs/" + job.id + "/correction";
  const post = payload => hub.fetch(new Request(endpoint, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  }));
  assert.equal((await post({ action: "resolved", quality: { status: "passed" } })).status, 409);
  await post({ action: "claim" });
  await post({ action: "requested" });
  assert.equal((await post({ action: "resolved", quality: { status: "warning" } })).status, 409);
  await post({ action: "review", detail: "uncertain send" });
  assert.equal((await (await post({ action: "claim" })).json()).acquired, false);
});

test("execution workflow advances after each completed step and closes when all steps finish", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: 99202, chatId: "-1001", ownerId: "42", text: "Build and deliver a test file",
      plan: { execution: { workflow: {
        version: 1, status: "running", currentStepId: "execute",
        steps: [
          { id: "execute", order: 1, status: "running" },
          { id: "verify", order: 2, status: "planned" },
          { id: "deliver", order: 3, status: "planned" }
        ]
      } } }
    })
  }));
  const job = (await intake.json()).job;
  const update = (id, status) => hub.fetch(new Request("https://hub-state/jobs/" + job.id + "/progress", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ executionStep: { id, status, detail: id + " " + status } })
  }));
  let response = await update("execute", "completed");
  let saved = (await response.json()).job;
  assert.equal(saved.plan.execution.workflow.steps[0].status, "completed");
  assert.equal(saved.plan.execution.workflow.currentStepId, "verify");
  assert.equal(saved.plan.execution.workflow.status, "running");
  await update("verify", "completed");
  response = await update("deliver", "completed");
  saved = (await response.json()).job;
  assert.equal(saved.plan.execution.workflow.currentStepId, null);
  assert.equal(saved.plan.execution.workflow.status, "completed");
});


test("self-correction records each handoff, review and resolution in the durable ledger", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const jobId = "44444444-4444-4444-8444-444444444444";
  storage.data.set("job:" + jobId, {
    id: jobId, chatId: "-1001", ownerId: "42", text: "Create a proof archive",
    state: "running", taskId: "manus-task-audit", createdAt: Date.now()
  });
  const endpoint = "https://hub-state/jobs/" + jobId + "/correction";
  const post = async body => hub.fetch(new Request(endpoint, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  }));
  const claim = await (await post({
    action: "claim",
    quality: { status: "failed", warnings: ["ARTIFACT_JSON_SCHEMA_INVALID"], checks: { allArtifactsValidated: false } }
  })).json();
  assert.equal(claim.acquired, true);
  assert.equal(claim.correction.history.length, 1);
  assert.equal(claim.correction.history[0].status, "sending");

  const requested = await (await post({ action: "requested", detail: "same-task message accepted" })).json();
  assert.equal(requested.correction.history[0].status, "requested");
  assert.ok(requested.correction.history[0].sentAt);

  const resolved = await (await post({
    action: "resolved",
    quality: { status: "passed", checks: { allArtifactsValidated: true }, expectedArtifacts: true, receivedArtifacts: 1, validatedArtifacts: 1, archiveVerified: true }
  })).json();
  assert.equal(resolved.correction.status, "resolved");
  assert.equal(resolved.correction.history[0].status, "resolved");
  assert.equal(resolved.correction.history[0].finalQuality.status, "passed");

  const ledger = await hub.fetch(new Request(
    "https://hub-state/jobs/" + jobId + "/ledger?chatId=-1001&ownerId=42"
  ));
  const body = await ledger.json();
  assert.equal(body.ledger.selfCorrection.history[0].status, "resolved");
});


test("exact artifact lookup ignores Ledger lookup jobs that quote the searched filename", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const lookupJob = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    chatId: "-1001", ownerId: "42",
    text: "گزارش آخرین درخواست مربوط به فایل synora-self-correction-test.zip",
    state: "completed", provider: "gemini", createdAt: 30
  };
  const originalJob = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    chatId: "-1001", ownerId: "42",
    text: "Run the Self-Correction artifact test",
    state: "completed", provider: "manus", taskId: "manus-self-correction-test",
    createdAt: 10
  };
  storage.data.set("job:" + lookupJob.id, lookupJob);
  storage.data.set("job:" + originalJob.id, originalJob);
  storage.data.set("delivery:manus:" + originalJob.taskId + ":artifact", {
    state: "done",
    receipt: { kind: "document", fileName: "synora-self-correction-test.zip", messageId: 652 }
  });

  const response = await hub.fetch(new Request(
    "https://hub-state/jobs?chatId=-1001&ownerId=42&filename=synora-self-correction-test.zip"
  ));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.jobs.map(job => job.id), [originalJob.id]);
});


test("self-correction review appends an event without rewriting the sent request history", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const intake = await hub.fetch(new Request("https://hub-state/intake", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ updateId: 99441, chatId: "-1001", ownerId: "42", text: "Repair an output" })
  }));
  const job = (await intake.json()).job;
  const endpoint = "https://hub-state/jobs/" + job.id + "/correction";
  const post = action => hub.fetch(new Request(endpoint, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, detail: "delivery follow-up" })
  }));
  await post("claim");
  await post("requested");
  await post("review");
  const stored = await (await hub.fetch(new Request("https://hub-state/jobs/" + job.id))).json();
  const history = stored.job.selfCorrection.history;
  assert.equal(stored.job.selfCorrection.status, "review");
  assert.equal(history.length, 2);
  assert.equal(history[0].status, "requested");
  assert.equal(history[1].status, "review");
});


test("text verification persists reviewed and unverified states without false success", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const id = "44444444-4444-4444-8444-444444444444";
  storage.data.set("job:" + id, {
    id, chatId: "-1001", ownerId: "42", state: "running",
    text: "A technical review request"
  });
  const response = await hub.fetch(new Request("https://hub-state/jobs/" + id + "/verification", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind: "text_response",
      verificationLevel: "structural_only",
      status: "unverified",
      checks: { responsePresent: true, independentReviewCompleted: false },
      independentReview: { status: "skipped", detail: "No different provider available." },
      warnings: ["Independent review was not run."]
    })
  }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.job.quality.status, "unverified");
  assert.equal(body.job.quality.independentReview.status, "skipped");
  assert.equal(body.job.state, "completed_with_warnings");
});


test("reply-to message lookup finds the tracked job across all Durable Object pages", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  for (let index = 0; index < 1205; index++) {
    const id = "job-" + String(index).padStart(4, "0");
    storage.data.set("job:" + id, {
      id, chatId: "-1001", ownerId: "42",
      statusMessageId: index === 1204 ? 98765 : index,
      updatedAt: index
    });
  }
  storage.data.set("job:foreign", {
    id: "foreign", chatId: "-1001", ownerId: "other",
    statusMessageId: 98765, updatedAt: 9999
  });
  const response = await hub.fetch(new Request(
    "https://hub-state/jobs/by-message?chatId=-1001&ownerId=42&messageId=98765"
  ));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.job.id, "job-1204");
  assert.equal(body.job.ownerId, "42");
});

test("reply-to message lookup resolves a final delivered text chunk by its receipt", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  storage.data.set("job:groq-response", {
    id: "groq-response", chatId: "-1001", ownerId: "42",
    provider: "groq", statusMessageId: 111, updatedAt: 20
  });
  storage.data.set("delivery:provider:groq-response:result:part:1", {
    state: "done", receipt: { messageId: 987, chatId: "-1001", kind: "text" }
  });
  const response = await hub.fetch(new Request(
    "https://hub-state/jobs/by-message?chatId=-1001&ownerId=42&messageId=987"
  ));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.job.id, "groq-response");
});

test("reply-to message lookup rejects invalid IDs and unrelated messages", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  storage.data.set("job:known", {
    id: "known", chatId: "-1001", ownerId: "42", statusMessageId: 123
  });
  const invalid = await hub.fetch(new Request(
    "https://hub-state/jobs/by-message?chatId=-1001&ownerId=42&messageId=0"
  ));
  assert.equal(invalid.status, 400);
  const missing = await hub.fetch(new Request(
    "https://hub-state/jobs/by-message?chatId=-1001&ownerId=42&messageId=999"
  ));
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, "message_not_linked");
});


test("project lifecycle supports rename, description, pause, resume, and GitHub binding", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const create = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", name: "Old name" })
  }));
  const project = (await create.json()).project;
  project.continuationArmed = true;
  hub.ctx.storage.data.set("project:" + project.id, project);
  const mutate = (operation, extra = {}) => hub.fetch(new Request(
    "https://hub-state/projects/" + project.id + "/lifecycle", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chatId: "-1001", ownerId: "42", operation, ...extra })
    }));
  let response = await mutate("rename", { name: "New name" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).project.name, "New name");
  response = await mutate("description", { description: "A durable project description." });
  assert.equal((await response.json()).project.description, "A durable project description.");
  response = await mutate("pause");
  const paused = (await response.json()).project;
  assert.equal(paused.lifecycleStatus, "paused");
  assert.equal(paused.continuationArmed, false);
  response = await mutate("resume");
  assert.equal((await response.json()).project.lifecycleStatus, "active");
  response = await mutate("github_bind", { repository: "owner/repository", branch: "feature/lifecycle" });
  const linked = (await response.json()).project;
  assert.equal(linked.githubRepo, "owner/repository");
  assert.equal(linked.githubBranch, "feature/lifecycle");
  assert.equal(linked.githubUrl, "https://github.com/owner/repository/tree/feature/lifecycle");
  assert.equal(linked.lifecycleHistory.length, 5);
});

test("project lifecycle rejects foreign owners and malformed GitHub refs", async () => {
  const hub = new HubState({ storage: new MemoryStorage() });
  const create = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", name: "Private project" })
  }));
  const project = (await create.json()).project;
  const forbidden = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/lifecycle", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "other", operation: "pause" })
  }));
  assert.equal(forbidden.status, 403);
  const invalid = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/lifecycle", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", operation: "github_bind", repository: "owner/repo", branch: "../main" })
  }));
  assert.equal(invalid.status, 400);
});

test("project history returns scoped lifecycle events and recent linked jobs", async () => {
  const storage = new MemoryStorage();
  const hub = new HubState({ storage });
  const create = await hub.fetch(new Request("https://hub-state/projects/new", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", name: "History project" })
  }));
  const project = (await create.json()).project;
  storage.data.set("job:linked", {
    id: "linked", chatId: "-1001", ownerId: "42", projectId: project.id,
    text: "Build the first version", state: "completed", provider: "groq",
    createdAt: 100, updatedAt: 200, resultMessage: "Build completed."
  });
  storage.data.set("job:foreign", {
    id: "foreign", chatId: "-1001", ownerId: "other", projectId: project.id,
    text: "Private", state: "completed", createdAt: 300, updatedAt: 300
  });
  await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/lifecycle", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: "-1001", ownerId: "42", operation: "rename", name: "History project renamed" })
  }));
  const history = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/history?chatId=-1001&ownerId=42"));
  const body = await history.json();
  assert.equal(history.status, 200);
  assert.equal(body.project.name, "History project renamed");
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].id, "linked");
  assert.equal(body.jobs[0].resultMessage, "Build completed.");
  assert.equal(body.project.lifecycleHistory[0].type, "renamed");
  const forbidden = await hub.fetch(new Request("https://hub-state/projects/" + project.id + "/history?chatId=-1001&ownerId=other"));
  assert.equal(forbidden.status, 403);
});

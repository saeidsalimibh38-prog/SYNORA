import test from "node:test";
import assert from "node:assert/strict";
import { createHubKernel } from "../src/core/kernel.js";

function store() {
  const rows = new Map();
  const completed = new Set();
  return {
    async createOrGet(job) { rows.set(job.id, structuredClone(job)); return { job: structuredClone(job), duplicate: false }; },
    async get(id) { return structuredClone(rows.get(id) || null); },
    async update(id, patch) { const row = { ...rows.get(id), ...structuredClone(patch) }; rows.set(id, row); return structuredClone(row); },
    async claimRun(id) { const row = rows.get(id); if (!row || row.status !== "queued") return false; rows.set(id, { ...row, status: "running" }); return true; },
    async completeOnce(id, eventId, patch) {
      const row = rows.get(id);
      if (completed.has(id)) return { job: structuredClone(row), duplicate: true };
      if (row.status !== "waiting_agent") throw new Error("HUB_JOB_NOT_WAITING_FOR_AGENT");
      const next = { ...row, ...structuredClone(patch) };
      rows.set(id, next);
      completed.add(id);
      return { job: structuredClone(next), duplicate: false };
    }
  };
}

function fixture(inspect) {
  const jobs = store();
  const kernel = createHubKernel({
    planner: { async plan() {
      return { intent: "project.build", route: "manus", provider: "manus", requiredCapabilities: ["project.build"] };
    } },
    agents: { async get(id) {
      return id === "manus" ? {
        id,
        capabilities: ["project.build"],
        async start() { return { status: "pending", externalTaskId: "external-77" }; },
        inspect
      } : null;
    } },
    jobs,
    createId: () => "job-refresh-1",
    clock: () => 5000
  });
  return { kernel };
}

test("kernel refresh leaves a still-running Manus task pending", async () => {
  const { kernel } = fixture(async () => ({ status: "pending", externalTaskId: "external-77" }));
  const submitted = await kernel.submit({ text: "Build project" });
  await kernel.run(submitted.job.id);
  const refreshed = await kernel.refresh(submitted.job.id);
  assert.equal(refreshed.pending, true);
  assert.equal(refreshed.job.status, "waiting_agent");
});

test("kernel refresh atomically completes the same job when Manus finishes", async () => {
  const { kernel } = fixture(async () => ({
    status: "completed",
    output: { text: "Build complete", artifacts: [{ name: "project.zip", mimeType: "application/zip", size: 99 }] }
  }));
  const submitted = await kernel.submit({ text: "Build project" });
  await kernel.run(submitted.job.id);
  const refreshed = await kernel.refresh(submitted.job.id);
  assert.equal(refreshed.job.status, "succeeded");
  assert.equal(refreshed.job.output.text, "Build complete");
  assert.equal(refreshed.job.output.artifacts[0].name, "project.zip");
  const repeated = await kernel.refresh(submitted.job.id);
  assert.equal(repeated.skipped, true);
});

test("kernel refresh records failed Manus tasks as terminal failures", async () => {
  const { kernel } = fixture(async () => ({ status: "failed", error: { code: "MANUS_TASK_FAILED" } }));
  const submitted = await kernel.submit({ text: "Build project" });
  await kernel.run(submitted.job.id);
  const refreshed = await kernel.refresh(submitted.job.id);
  assert.equal(refreshed.job.status, "failed");
  assert.equal(refreshed.job.error.code, "MANUS_TASK_FAILED");
});

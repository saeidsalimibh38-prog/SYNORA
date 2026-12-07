import test from "node:test";
import assert from "node:assert/strict";
import { createHubPollScheduler, HUB_POLL_SCHEDULER_DEFAULTS } from "../src/core/poll-scheduler.js";

test("poll scheduler refreshes waiting jobs with bounded concurrency", async () => {
  let active = 0;
  let peak = 0;
  const refreshed = [];
  const scheduler = createHubPollScheduler({
    listOwners: async () => ["owner-a"],
    createRuntimeForOwner: async () => ({
      jobs: { async listWaiting() { return Array.from({ length: 9 }, (_, i) => ({ id: "job-" + i, createdAt: 1000 })); } },
      kernel: { async refresh(id) {
        active++;
        peak = Math.max(peak, active);
        await Promise.resolve();
        refreshed.push(id);
        active--;
        return { pending: id.endsWith("8") };
      } }
    }),
    clock: () => 2000,
    concurrency: 3,
    batchSize: 10
  });
  const report = await scheduler.run();
  assert.equal(peak, 3);
  assert.equal(refreshed.length, 9);
  assert.equal(report.refreshed, 8);
  assert.equal(report.pending, 1);
  assert.equal(report.jobsFound, 9);
});

test("poll scheduler skips stale jobs and caps per-owner batch size", async () => {
  let receivedLimit = 0;
  const scheduler = createHubPollScheduler({
    listOwners: async () => ["owner-a"],
    createRuntimeForOwner: async () => ({
      jobs: { async listWaiting({ limit }) {
        receivedLimit = limit;
        return [
          { id: "stale", createdAt: 1 },
          { id: "fresh", createdAt: 99_999 }
        ];
      } },
      kernel: { async refresh(id) { assert.equal(id, "fresh"); return { pending: true }; } }
    }),
    clock: () => 100_000,
    batchSize: 500,
    maxAgeMs: 60_000
  });
  const report = await scheduler.run();
  assert.equal(receivedLimit, 100);
  assert.equal(report.skippedStale, 1);
  assert.equal(report.pending, 1);
});

test("poll scheduler isolates owner failures and validates injected dependencies", async () => {
  const errors = [];
  const scheduler = createHubPollScheduler({
    listOwners: async () => ["bad-owner", "good-owner"],
    createRuntimeForOwner: async owner => {
      if (owner === "bad-owner") throw Object.assign(new Error("offline"), { code: "OWNER_OFFLINE" });
      return {
        jobs: { async listWaiting() { return [{ id: "job-1", createdAt: 1000 }]; } },
        kernel: { async refresh() { throw Object.assign(new Error("temporary"), { code: "MANUS_TIMEOUT" }); } }
      };
    },
    clock: () => 1000,
    onError: async error => errors.push(error)
  });
  const report = await scheduler.run();
  assert.equal(report.failed, 2);
  assert.deepEqual(errors.map(item => item.code), ["OWNER_OFFLINE", "MANUS_TIMEOUT"]);
  assert.throws(() => createHubPollScheduler({}), /HUB_SCHEDULER_OWNER_LIST_REQUIRED/);
  assert.equal(HUB_POLL_SCHEDULER_DEFAULTS.concurrency, 4);
});

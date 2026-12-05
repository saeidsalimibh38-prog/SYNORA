import test from "node:test";
import assert from "node:assert/strict";
import { buildGuardianEvents } from "../src/guardian.js";

test("guardian establishes a baseline without historical alerts", () => {
  assert.deepEqual(buildGuardianEvents(null, {
    checkedAt: 2000,
    issues: { "12": { state: "open", updatedAt: "2026-12-06T00:00:00Z" } },
    runs: { "90": { status: "completed", conclusion: "failure", createdAt: "2026-12-05T00:00:00Z" } }
  }), []);
});

test("guardian reports project state changes and new comments", () => {
  const previous = {
    checkedAt: Date.parse("2026-12-06T00:00:00Z"),
    issues: {
      "12": { state: "open", updatedAt: "2026-12-06T00:00:00Z", comments: 1, title: "Todo", url: "https://github.com/example/repo/issues/12" },
      "13": { state: "open", updatedAt: "2026-12-06T00:00:00Z", comments: 1, title: "Notes", url: "https://github.com/example/repo/issues/13" }
    },
    runs: {}
  };
  const current = {
    checkedAt: previous.checkedAt + 300000,
    issues: {
      "12": { state: "closed", updatedAt: "2026-12-06T00:04:00Z", comments: 1, title: "Todo", url: "https://github.com/example/repo/issues/12" },
      "13": { state: "open", updatedAt: "2026-12-06T00:04:00Z", comments: 2, title: "Notes", url: "https://github.com/example/repo/issues/13" }
    },
    runs: {}
  };
  const events = buildGuardianEvents(previous, current);
  assert.equal(events.length, 2);
  assert.equal(events[0].type, "issue_state");
  assert.equal(events[1].type, "issue_activity");
});

test("guardian reports only newly completed workflow runs", () => {
  const previous = {
    checkedAt: Date.parse("2026-12-06T00:00:00Z"),
    issues: {},
    runs: {
      "100": { status: "in_progress", conclusion: null, createdAt: "2026-12-06T00:00:00Z" },
      "99": { status: "completed", conclusion: "failure", createdAt: "2026-12-05T00:00:00Z" }
    }
  };
  const current = {
    checkedAt: previous.checkedAt + 300000,
    issues: {},
    runs: {
      "100": { status: "completed", conclusion: "failure", createdAt: "2026-12-06T00:01:00Z", name: "Build", url: "https://github.com/example/repo/actions/runs/100" },
      "99": { status: "completed", conclusion: "failure", createdAt: "2026-12-05T00:00:00Z" }
    }
  };
  const events = buildGuardianEvents(previous, current);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "workflow_failure");
  assert.equal(events[0].id, "run-100-failure");
});

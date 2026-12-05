import test from "node:test";
import assert from "node:assert/strict";
import {
  JOB_OPERATIONS,
  JOB_STATES,
  createJobRecord,
  isTaskId
} from "../src/core/job-model.js";
import {
  PROVIDER_REGISTRY,
  getProvider,
  listProviderCapabilities,
  providerSupports
} from "../src/core/capability-registry.js";
import {
  classifyError,
  isRetryableStatus,
  makePolicyError
} from "../src/core/error-policy.js";
import {
  canRetryReservation,
  isValidIdempotencyKey,
  serializeFingerprint
} from "../src/core/idempotency-policy.js";

test("job model validates the stable task contract without persistence", () => {
  assert.equal(isTaskId("AbCdEf0123456789AbCdEf"), true);
  assert.equal(isTaskId("short"), false);
  assert.ok(JOB_STATES.includes("pending"));
  assert.ok(JOB_OPERATIONS.includes("task.create"));
  assert.deepEqual(createJobRecord({ taskId: "AbCdEf0123456789AbCdEf" }), {
    provider_id: "manus",
    operation: "task.create",
    state: "pending",
    task_id: "AbCdEf0123456789AbCdEf"
  });
  assert.throws(() => createJobRecord({ operation: "unknown" }), /Unsupported job operation/);
});

test("capability registry is metadata-only and keeps Manus as default", () => {
  assert.equal(getProvider().id, "manus");
  assert.equal(PROVIDER_REGISTRY.manus.label, "Manus");
  assert.equal(providerSupports("manus", "task.create"), true);
  assert.equal(providerSupports("manus", "image.generate"), false);
  assert.equal(providerSupports("missing", "task.create"), false);
  assert.deepEqual(listProviderCapabilities().map(item => item.id), ["manus", "gemini", "openrouter"]);
});

test("error policy preserves the legacy retry status rule", () => {
  assert.equal(isRetryableStatus(429), true);
  assert.equal(isRetryableStatus(502), true);
  assert.equal(isRetryableStatus(400), false);
  assert.equal(isRetryableStatus(600), true);
  assert.deepEqual(classifyError({ status: 503, monitoringStage: "configuration" }), {
    category: "configuration", status: 503, retryable: true
  });
  assert.deepEqual(classifyError({ status: 409, monitoringStage: "provider_selection", retryable: false }), {
    category: "provider", status: 409, retryable: false
  });
  const error = makePolicyError("bad request", { status: 400 });
  assert.equal(error.retryable, false);
});

test("idempotency policy preserves fingerprint serialization and safe retry decisions", () => {
  assert.equal(isValidIdempotencyKey("phase1-key-123456"), true);
  assert.equal(isValidIdempotencyKey("too-short"), false);
  assert.equal(isValidIdempotencyKey("phase1 key 123456"), false);
  assert.equal(serializeFingerprint({ operation: "task.create", provider_id: "manus" }), '{"operation":"task.create","provider_id":"manus"}');
  assert.equal(canRetryReservation({ state: "pending", last_error: { retryable: true } }), true);
  assert.equal(canRetryReservation({ state: "pending", last_error: { code: "MANUS_HTTP_ERROR" } }), true);
  assert.equal(canRetryReservation({ state: "pending", last_error: { code: "NETWORK_TIMEOUT" } }), false);
  assert.equal(canRetryReservation({ state: "pending", last_error: { code: "IDEMPOTENCY_OUTCOME_UNCERTAIN", retryable: false } }), false);
  assert.equal(canRetryReservation({ state: "completed", last_error: { retryable: true } }), false);
  assert.equal(canRetryReservation({ state: "pending", created_at: 1000 }, { operation: "image.generate", stalePendingMs: 60000, now: 61000 }), true);
});

export const LIFECYCLE_STATES = Object.freeze([
  "accepted",
  "queued",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "cancelled"
]);

const TERMINAL_STATES = new Set(["succeeded", "failed", "cancelled"]);

const ALLOWED_TRANSITIONS = Object.freeze({
  accepted: Object.freeze(["queued", "running", "failed", "cancelled"]),
  queued: Object.freeze(["running", "failed", "cancelled"]),
  running: Object.freeze(["waiting", "succeeded", "failed", "cancelled"]),
  waiting: Object.freeze(["running", "succeeded", "failed", "cancelled"]),
  succeeded: Object.freeze([]),
  failed: Object.freeze([]),
  cancelled: Object.freeze([])
});

export function canTransitionJob(from, to) {
  return typeof from === "string" &&
    typeof to === "string" &&
    Boolean(ALLOWED_TRANSITIONS[from]?.includes(to));
}

export function isTerminalJobState(state) {
  return TERMINAL_STATES.has(state);
}

export function createLifecycleRecord({ jobId, providerId = "manus", operation = "task.create", now = Date.now() } = {}) {
  if (typeof jobId !== "string" || !jobId.trim()) {
    throw new TypeError("A non-empty jobId is required.");
  }
  if (typeof providerId !== "string" || !providerId.trim()) {
    throw new TypeError("A non-empty providerId is required.");
  }
  if (typeof operation !== "string" || !operation.trim()) {
    throw new TypeError("A non-empty operation is required.");
  }
  if (!Number.isFinite(now)) {
    throw new TypeError("now must be a finite timestamp.");
  }

  return Object.freeze({
    job_id: jobId,
    provider_id: providerId,
    operation,
    state: "accepted",
    progress: 0,
    created_at: now,
    updated_at: now,
    started_at: null,
    finished_at: null
  });
}

export function transitionJob(record, nextState, { now = Date.now(), progress, errorCode } = {}) {
  if (!record || typeof record !== "object" || !LIFECYCLE_STATES.includes(record.state)) {
    throw new TypeError("A valid job lifecycle record is required.");
  }
  if (!Number.isFinite(now) || now < record.updated_at) {
    throw new TypeError("now must be a finite timestamp not earlier than updated_at.");
  }
  if (!canTransitionJob(record.state, nextState)) {
    throw new Error("Invalid job state transition: " + record.state + " -> " + nextState);
  }

  let nextProgress = record.progress;
  if (progress !== undefined) {
    if (!Number.isFinite(progress) || progress < 0 || progress > 100 || progress < record.progress) {
      throw new RangeError("progress must be between the current progress and 100.");
    }
    nextProgress = progress;
  }
  if (nextState === "succeeded") nextProgress = 100;

  const next = {
    ...record,
    state: nextState,
    progress: nextProgress,
    updated_at: now,
    started_at: record.started_at === null && nextState === "running" ? now : record.started_at,
    finished_at: isTerminalJobState(nextState) ? now : null
  };

  if (errorCode !== undefined) {
    if (nextState !== "failed" || typeof errorCode !== "string" || !errorCode.trim() || errorCode.length > 100) {
      throw new TypeError("errorCode is allowed only as a non-empty code on failed jobs.");
    }
    next.error_code = errorCode;
  }

  return Object.freeze(next);
}

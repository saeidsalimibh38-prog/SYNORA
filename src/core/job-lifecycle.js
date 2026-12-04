export const LIFECYCLE_STATES = Object.freeze([
  "accepted", "queued", "running", "waiting", "succeeded", "failed", "cancelled"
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
  return typeof from === "string" && typeof to === "string" &&
    Boolean(ALLOWED_TRANSITIONS[from]?.includes(to));
}

export function isTerminalJobState(state) {
  return TERMINAL_STATES.has(state);
}

export function createLifecycleRecord({ jobId, providerId = "manus", operation = "task.create", now = Date.now() } = {}) {
  if (typeof jobId !== "string" || !jobId.trim()) throw new TypeError("A non-empty jobId is required.");
  if (typeof providerId !== "string" || !providerId.trim()) throw new TypeError("A non-empty providerId is required.");
  if (typeof operation !== "string" || !operation.trim()) throw new TypeError("A non-empty operation is required.");
  if (!Number.isFinite(now)) throw new TypeError("now must be a finite timestamp.");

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


export const JOB_STORAGE_PREFIX = "synora:job:v1:";

export async function createPersistedJob(storage, record) {
  if (!storage || typeof storage.transaction !== "function") throw new TypeError("Transactional storage is required.");
  if (!record || typeof record.job_id !== "string" || !record.job_id.trim()) throw new TypeError("A valid job record is required.");
  return storage.transaction(async txn => {
    const key = JOB_STORAGE_PREFIX + record.job_id;
    const existing = await txn.get(key);
    if (existing) return Object.freeze({ created: false, record: existing });
    await txn.put(key, record);
    return Object.freeze({ created: true, record });
  });
}

export async function readPersistedJob(storage, jobId) {
  if (!storage || typeof storage.get !== "function") throw new TypeError("Storage is required.");
  if (typeof jobId !== "string" || !jobId.trim()) throw new TypeError("A valid jobId is required.");
  const record = await storage.get(JOB_STORAGE_PREFIX + jobId);
  return record || null;
}

export async function transitionPersistedJob(storage, jobId, nextState, options = {}) {
  if (!storage || typeof storage.transaction !== "function") throw new TypeError("Transactional storage is required.");
  if (typeof jobId !== "string" || !jobId.trim()) throw new TypeError("A valid jobId is required.");
  return storage.transaction(async txn => {
    const key = JOB_STORAGE_PREFIX + jobId;
    const current = await txn.get(key);
    if (!current) return null;
    const next = current.state === nextState && nextState === "waiting" && typeof options.taskId === "string"
      ? { ...current }
      : { ...transitionJob(current, nextState, options) };
    if (typeof options.taskId === "string" && options.taskId.trim()) {
      if (!/^[A-Za-z0-9._:-]{1,200}$/.test(options.taskId)) throw new TypeError("Invalid taskId.");
      next.task_id = options.taskId;
      next.recovery_status = "tracked";
    }
    if (typeof options.recoveryStatus === "string") {
      if (!["tracked", "outcome_unknown", "not_dispatched"].includes(options.recoveryStatus)) throw new TypeError("Invalid recoveryStatus.");
      next.recovery_status = options.recoveryStatus;
    }
    await txn.put(key, next);
    if (typeof next.task_id === "string") await txn.put("synora:job-by-task:v1:" + next.task_id, { job_id: jobId });
    return Object.freeze(next);
  });
}


export async function recoverStaleJobs(storage, { now = Date.now(), staleAfterMs = 120000, limit = 500 } = {}) {
  if (!storage || typeof storage.list !== "function" || typeof storage.transaction !== "function") {
    throw new TypeError("Listable transactional storage is required.");
  }
  if (!Number.isFinite(now) || !Number.isInteger(staleAfterMs) || staleAfterMs < 60000 || staleAfterMs > 86400000) {
    throw new TypeError("Invalid recovery time settings.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new RangeError("limit must be between 1 and 1000.");
  const recovered = [];
  let cursor;
  do {
    const page = await storage.list({ prefix: JOB_STORAGE_PREFIX, limit, ...(cursor ? { cursor } : {}) });
    for (const [key, record] of page.entries()) {
      if (!record || !["accepted", "queued", "running"].includes(record.state) ||
          !Number.isFinite(record.updated_at) || now - record.updated_at < staleAfterMs) continue;
      const jobId = key.slice(JOB_STORAGE_PREFIX.length);
      const next = record.state === "running"
        ? await transitionPersistedJob(storage, jobId, "waiting", {
            now: Math.max(now, record.updated_at),
            recoveryStatus: typeof record.task_id === "string" ? "tracked" : "outcome_unknown"
          })
        : await transitionPersistedJob(storage, jobId, "failed", {
            now: Math.max(now, record.updated_at),
            errorCode: "JOB_INTERRUPTED_BEFORE_DISPATCH",
            recoveryStatus: "not_dispatched"
          });
      if (next) recovered.push(next);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return Object.freeze({ scanned_at: now, recovered_count: recovered.length, recovered: Object.freeze(recovered) });
}

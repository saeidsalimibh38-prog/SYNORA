export const JOB_STATES = Object.freeze([
  "pending",
  "running",
  "completed",
  "failed"
]);

export const JOB_OPERATIONS = Object.freeze([
  "task.create",
  "task.continue",
  "task.sendMessage",
  "task.result"
]);

export const TASK_ID_PATTERN = /^[A-Za-z0-9]{22}$/;

export function isTaskId(value) {
  return typeof value === "string" && TASK_ID_PATTERN.test(value);
}

export function isJobState(value) {
  return typeof value === "string" && JOB_STATES.includes(value);
}

export function isJobOperation(value) {
  return typeof value === "string" && JOB_OPERATIONS.includes(value);
}

export function createJobRecord(input = {}) {
  const providerId = typeof input.providerId === "string" ? input.providerId : "manus";
  const operation = typeof input.operation === "string" ? input.operation : "task.create";
  const state = typeof input.state === "string" ? input.state : "pending";
  if (!isJobOperation(operation)) throw new TypeError("Unsupported job operation.");
  if (!isJobState(state)) throw new TypeError("Unsupported job state.");
  return Object.freeze({
    provider_id: providerId,
    operation,
    state,
    ...(isTaskId(input.taskId) ? { task_id: input.taskId } : {})
  });
}

import { getProvider, providerSupports } from "./capability-registry.js";
import { createLifecycleRecord, transitionJob } from "./job-lifecycle.js";

const OPERATION_CAPABILITIES = Object.freeze({
  "task.create": "task.create",
  "task.continue": "task.continue",
  "task.sendMessage": "task.messages",
  "task.result": "task.result",
  "image.generate": "image.generate",
  "image.edit": "image.edit"
});

const IMAGE_GENERATION_TERMS = /(?:تصویر|عکس|عکسی).{0,24}(?:بساز|ایجاد کن|تولید کن)|(?:بساز|ایجاد کن|تولید کن).{0,24}(?:تصویر|عکس)|generate\s+(?:an?\s+)?image/i;
const IMAGE_EDIT_TERMS = /(?:ویرایش|ادیت|تغییر).{0,24}(?:تصویر|عکس)|(?:تصویر|عکس).{0,24}(?:ویرایش|ادیت|تغییر)|edit\s+(?:an?\s+)?image/i;
const CONTINUE_TERMS = /(?:ادامه بده|ادامهٔ کار|ادامه کار|ادامه درخواست|continue (?:the )?task)/i;

function inferOperation(input, text) {
  if (typeof input.operation === "string" && input.operation.trim()) {
    return input.operation.trim();
  }
  if (IMAGE_EDIT_TERMS.test(text)) return "image.edit";
  if (IMAGE_GENERATION_TERMS.test(text)) return "image.generate";
  if (input.taskId && CONTINUE_TERMS.test(text)) return "task.continue";
  return "task.create";
}

export function createExecutionPlan(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Coordinator input must be an object.");
  }

  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text && !input.operation) {
    throw new TypeError("A non-empty text or explicit operation is required.");
  }
  if (text.length > 20000) {
    throw new RangeError("Coordinator text exceeds the 20000 character limit.");
  }

  const operation = inferOperation(input, text);
  const capability = OPERATION_CAPABILITIES[operation];
  if (!capability) {
    return Object.freeze({
      decision: "unsupported_operation",
      operation,
      capability: null,
      provider_id: null,
      execution: "not_started"
    });
  }

  const requestedProvider = typeof input.providerId === "string" && input.providerId.trim()
    ? input.providerId.trim()
    : "manus";
  const provider = getProvider(requestedProvider);

  if (!provider) {
    return Object.freeze({
      decision: "unknown_provider",
      operation,
      capability,
      provider_id: requestedProvider,
      execution: "not_started"
    });
  }

  if (!providerSupports(requestedProvider, capability)) {
    return Object.freeze({
      decision: "unsupported_capability",
      operation,
      capability,
      provider_id: requestedProvider,
      execution: "not_started"
    });
  }

  return Object.freeze({
    decision: "ready",
    operation,
    capability,
    provider_id: requestedProvider,
    input_text: text,
    ...(typeof input.taskId === "string" ? { task_id: input.taskId } : {}),
    execution: "not_started"
  });
}

export function createCoordinatedJob(plan, { jobId, now = Date.now() } = {}) {
  if (!plan || plan.decision !== "ready") {
    throw new TypeError("A ready coordinator plan is required to create a job.");
  }
  const lifecycle = createLifecycleRecord({
    jobId,
    providerId: plan.provider_id,
    operation: plan.operation,
    now
  });
  return Object.freeze({
    plan,
    lifecycle
  });
}

export function advanceCoordinatedJob(job, nextState, options = {}) {
  if (!job || !job.lifecycle) throw new TypeError("A coordinated job is required.");
  return Object.freeze({
    ...job,
    lifecycle: transitionJob(job.lifecycle, nextState, options)
  });
}

export function describeCoordinatorDecision(plan) {
  if (!plan || typeof plan !== "object") throw new TypeError("A coordinator plan is required.");
  switch (plan.decision) {
    case "ready": return "ready";
    case "unknown_provider": return "unknown_provider";
    case "unsupported_capability": return "unsupported_capability";
    case "unsupported_operation": return "unsupported_operation";
    default: return "invalid_plan";
  }
}

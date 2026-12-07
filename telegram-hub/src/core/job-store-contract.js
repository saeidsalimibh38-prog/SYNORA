/**
 * Contract for durable job persistence used by createHubKernel.
 *
 * createOrGet atomically enforces scoped idempotency.
 * claimRun atomically transitions queued -> running.
 * completeOnce atomically stores a verified callback result, terminal state,
 * and event receipt in one transaction. Duplicate events return duplicate=true.
 *
 * Required methods:
 * - createOrGet(job): create once or return the existing idempotent job.
 * - get(jobId): return a job or null.\n * - listWaiting({limit}): return a bounded, oldest-first list of waiting jobs scoped to this owner.
 * - update(jobId, patch): atomically patch allowed mutable fields.
 * - claimRun(jobId): atomically transition queued -> running; return true once.
 * - completeOnce(jobId, eventId, patch): atomically complete a waiting job once.
 * - claimDelivery(jobId, eventId): atomically claim one at-most-once delivery.
 * - finishDelivery(jobId, eventId, result): record delivered or human-review state.
 *
 * Implementations must scope job IDs and idempotency keys to the authenticated
 * owner/tenant. Never store provider credentials in job records.
 */
export const HUB_JOB_STORE_METHODS = Object.freeze([
  "createOrGet", "get", "listWaiting", "update", "claimRun", "completeOnce", "claimDelivery", "finishDelivery"
]);

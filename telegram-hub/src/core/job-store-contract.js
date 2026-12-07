/**
 * Contract for durable job persistence used by createHubKernel.
 *
 * createOrGet must atomically enforce the scoped idempotency key and return
 * { job, duplicate }. claimRun and claimEvent must also be atomic.
 *
 * Required methods:
 * - createOrGet(job): create once or return the existing idempotent job.
 * - get(jobId): return a job or null.
 * - update(jobId, patch): atomically patch and return the stored job.
 * - claimRun(jobId): atomically transition queued -> running; return true once.
 * - claimEvent(jobId, eventId): atomically record an external event once.
 * - hasEvent(jobId, eventId): read whether an event was already recorded.
 *
 * Implementations must scope job IDs, idempotency keys and event IDs to the
 * authenticated owner/tenant. Never store provider credentials in job records.
 */
export const HUB_JOB_STORE_METHODS = Object.freeze([
  "createOrGet", "get", "update", "claimRun", "claimEvent", "hasEvent"
]);

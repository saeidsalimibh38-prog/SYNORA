/**
 * Contract for durable job persistence used by createHubKernel.
 *
 * Implementations must make claimRun(jobId) and claimEvent(jobId, eventId)
 * atomic. A Durable Object, SQL database, or another transactional store can
 * implement this contract without changing the execution kernel.
 *
 * Required methods:
 * - create(job): persist a new queued job and return the stored record.
 * - get(jobId): return a job or null.
 * - update(jobId, patch): atomically patch and return the stored job.
 * - findByIdempotencyKey(key): return the matching job or null.
 * - claimRun(jobId): atomically transition queued -> running; return true once.
 * - claimEvent(jobId, eventId): atomically record an external event once.
 *
 * Store implementations must scope idempotency keys and event IDs to the
 * authenticated owner/tenant. Never store provider credentials in job records.
 */
export const HUB_JOB_STORE_METHODS = Object.freeze([
  "create", "get", "update", "findByIdempotencyKey", "claimRun", "claimEvent"
]);

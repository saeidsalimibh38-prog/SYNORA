const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

/**
 * One bounded reconciliation cycle for asynchronous Hub jobs.
 * Owner enumeration and runtime construction are injected; no transport or
 * provider credentials cross this scheduler boundary.
 */
export function createHubPollScheduler({
  listOwners,
  createRuntimeForOwner,
  clock = () => Date.now(),
  batchSize = DEFAULT_BATCH_SIZE,
  concurrency = DEFAULT_CONCURRENCY,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  onError = () => {},
  onResult = async () => {}
} = {}) {
  if (typeof listOwners !== "function") throw new TypeError("HUB_SCHEDULER_OWNER_LIST_REQUIRED");
  if (typeof createRuntimeForOwner !== "function") throw new TypeError("HUB_SCHEDULER_RUNTIME_FACTORY_REQUIRED");

  const limit = boundedInteger(batchSize, DEFAULT_BATCH_SIZE, 1, 100);
  const workers = boundedInteger(concurrency, DEFAULT_CONCURRENCY, 1, 8);
  const ageLimit = Math.max(60_000, Number(maxAgeMs) || DEFAULT_MAX_AGE_MS);

  return Object.freeze({
    async run() {
      const owners = await listOwners({ limit: 500 });
      if (!Array.isArray(owners)) throw new TypeError("HUB_SCHEDULER_OWNER_LIST_INVALID");
      const report = { ownersVisited: 0, jobsFound: 0, refreshed: 0, pending: 0, failed: 0, skippedStale: 0 };

      for (const ownerValue of owners.slice(0, 500)) {
        const ownerId = String(ownerValue ?? "").trim();
        if (!ownerId) continue;
        report.ownersVisited++;

        let runtime;
        try {
          runtime = await createRuntimeForOwner(ownerId);
        } catch (error) {
          report.failed++;
          await onError({ ownerId, phase: "runtime", code: String(error?.code || "HUB_SCHEDULER_RUNTIME_FAILED") });
          continue;
        }
        const kernel = runtime?.kernel;
        const jobs = runtime?.jobs;
        if (!kernel || typeof kernel.refresh !== "function" || !jobs || typeof jobs.listWaiting !== "function") {
          report.failed++;
          await onError({ ownerId, phase: "contract", code: "HUB_SCHEDULER_CONTRACT_INVALID" });
          continue;
        }

        let waiting;
        try {
          waiting = await jobs.listWaiting({ limit });
          if (!Array.isArray(waiting)) throw new TypeError("HUB_SCHEDULER_JOB_LIST_INVALID");
        } catch (error) {
          report.failed++;
          await onError({ ownerId, phase: "list", code: String(error?.code || "HUB_SCHEDULER_LIST_FAILED") });
          continue;
        }

        report.jobsFound += waiting.length;
        let cursor = 0;
        const worker = async () => {
          while (cursor < waiting.length) {
            const job = waiting[cursor++];
            if (!job?.id) continue;
            const createdAt = Number(job.createdAt || 0);
            if (createdAt > 0 && Number(clock()) - createdAt > ageLimit) {
              report.skippedStale++;
              continue;
            }
            try {
              const result = await kernel.refresh(job.id);
              await onResult({ ownerId, job: result?.job || job, result, runtime });
              if (result?.pending) report.pending++;
              else if (!result?.skipped) report.refreshed++;
            } catch (error) {
              report.failed++;
              await onError({
                ownerId, jobId: String(job.id), phase: "refresh",
                code: String(error?.code || "HUB_SCHEDULER_REFRESH_FAILED")
              });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(workers, waiting.length) }, worker));
      }
      return report;
    }
  });
}

export const HUB_POLL_SCHEDULER_DEFAULTS = Object.freeze({
  batchSize: DEFAULT_BATCH_SIZE,
  concurrency: DEFAULT_CONCURRENCY,
  maxAgeMs: DEFAULT_MAX_AGE_MS
});

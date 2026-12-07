const DEFAULT_BATCH_SIZE = 25;
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function boundedInteger(value, fallback, min, max) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

/**
 * One bounded reconciliation cycle for asynchronous Hub jobs.
 * The owner enumerator and per-owner store factory are injected; this module
 * knows nothing about Telegram, Cloudflare bindings, or provider credentials.
 */
export function createHubPollScheduler({
  listOwners,
  createKernelForOwner,
  clock = () => Date.now(),
  batchSize = DEFAULT_BATCH_SIZE,
  concurrency = DEFAULT_CONCURRENCY,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  onError = () => {}
} = {}) {
  if (typeof listOwners !== "function") throw new TypeError("HUB_SCHEDULER_OWNER_LIST_REQUIRED");
  if (typeof createKernelForOwner !== "function") throw new TypeError("HUB_SCHEDULER_KERNEL_FACTORY_REQUIRED");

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

        let store;
        let kernel;
        try {
          kernel = await createKernelForOwner(ownerId);
          store = kernel?.jobs || null;
        } catch (error) {
          report.failed++;
          await onError({ ownerId, phase: "kernel", code: String(error?.code || "HUB_SCHEDULER_KERNEL_FAILED") });
          continue;
        }
        if (!kernel || typeof kernel.refresh !== "function" || !store || typeof store.listWaiting !== "function") {
          report.failed++;
          await onError({ ownerId, phase: "contract", code: "HUB_SCHEDULER_CONTRACT_INVALID" });
          continue;
        }

        let jobs;
        try {
          jobs = await store.listWaiting({ limit });
          if (!Array.isArray(jobs)) throw new TypeError("HUB_SCHEDULER_JOB_LIST_INVALID");
        } catch (error) {
          report.failed++;
          await onError({ ownerId, phase: "list", code: String(error?.code || "HUB_SCHEDULER_LIST_FAILED") });
          continue;
        }

        report.jobsFound += jobs.length;
        let cursor = 0;
        const worker = async () => {
          while (cursor < jobs.length) {
            const job = jobs[cursor++];
            if (!job?.id) continue;
            const createdAt = Number(job.createdAt || 0);
            if (createdAt > 0 && Number(clock()) - createdAt > ageLimit) {
              report.skippedStale++;
              continue;
            }
            try {
              const result = await kernel.refresh(job.id);
              if (result?.pending) report.pending++;
              else if (result?.skipped) { /* already settled by another worker */ }
              else report.refreshed++;
            } catch (error) {
              report.failed++;
              await onError({
                ownerId,
                jobId: String(job.id),
                phase: "refresh",
                code: String(error?.code || "HUB_SCHEDULER_REFRESH_FAILED")
              });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, worker));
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

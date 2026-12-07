const JOB_KEY_PREFIX = "job:";
const IDEMPOTENCY_KEY_PREFIX = "idem:";
const EVENT_KEY_PREFIX = "event:";

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function requireId(value, code) {
  const id = String(value ?? "").trim();
  if (!id || id.length > 200) throw new TypeError(code);
  return id;
}

function allowedTransition(from, to) {
  return (from === "queued" && to === "running")
    || (from === "running" && ["waiting_agent", "succeeded", "failed"].includes(to))
    || (from === "waiting_agent" && ["succeeded", "failed"].includes(to))
    || from === to;
}

/**
 * Cloudflare Durable Object implementation of the SYNORA job-store contract.
 * Bind this class to a dedicated Preview-only namespace before use.
 * One object is selected per authenticated owner by the client adapter.
 */
export class HubJobStoreDurableObject {
  constructor(ctx) {
    this.ctx = ctx;
    this.storage = ctx.storage;
  }

  async createOrGet(job) {
    if (!job || typeof job !== "object" || Array.isArray(job)) throw new TypeError("HUB_JOB_INVALID");
    const id = requireId(job.id, "HUB_JOB_ID_REQUIRED");
    const idempotencyKey = job.request?.idempotencyKey
      ? requireId(job.request.idempotencyKey, "HUB_IDEMPOTENCY_KEY_INVALID")
      : null;

    return this.storage.transaction(async txn => {
      if (idempotencyKey) {
        const existingId = await txn.get(IDEMPOTENCY_KEY_PREFIX + encodeURIComponent(idempotencyKey));
        if (existingId) {
          const existing = await txn.get(JOB_KEY_PREFIX + existingId);
          if (existing) return { job: clone(existing), duplicate: true };
        }
      }
      const key = JOB_KEY_PREFIX + id;
      if (await txn.get(key)) throw new Error("HUB_JOB_ID_CONFLICT");
      const record = clone(job);
      await txn.put(key, record);
      if (idempotencyKey) {
        await txn.put(IDEMPOTENCY_KEY_PREFIX + encodeURIComponent(idempotencyKey), id);
      }
      return { job: clone(record), duplicate: false };
    });
  }

  async get(jobId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    return clone(await this.storage.get(JOB_KEY_PREFIX + id) || null);
  }

  async update(jobId, patch) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TypeError("HUB_JOB_PATCH_INVALID");
    const allowed = new Set(["status", "updatedAt", "externalTaskId", "output", "error"]);
    if (Object.keys(patch).some(key => !allowed.has(key))) throw new TypeError("HUB_JOB_PATCH_FIELD_FORBIDDEN");

    return this.storage.transaction(async txn => {
      const key = JOB_KEY_PREFIX + id;
      const current = await txn.get(key);
      if (!current) throw new Error("HUB_JOB_NOT_FOUND");
      if (patch.status && !allowedTransition(current.status, patch.status)) {
        throw new Error("HUB_JOB_STATE_TRANSITION_INVALID");
      }
      const next = { ...current, ...clone(patch) };
      await txn.put(key, next);
      return clone(next);
    });
  }

  async claimRun(jobId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    return this.storage.transaction(async txn => {
      const key = JOB_KEY_PREFIX + id;
      const current = await txn.get(key);
      if (!current || current.status !== "queued") return false;
      await txn.put(key, { ...current, status: "running" });
      return true;
    });
  }

  async claimEvent(jobId, eventId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    const event = requireId(eventId, "HUB_EVENT_ID_REQUIRED");
    return this.storage.transaction(async txn => {
      const job = await txn.get(JOB_KEY_PREFIX + id);
      if (!job || job.status !== "waiting_agent") return false;
      const key = EVENT_KEY_PREFIX + id + ":" + encodeURIComponent(event);
      const completionKey = "completion:" + id;
      if (await txn.get(completionKey) || await txn.get(key)) return false;
      await txn.put(key, true);
      await txn.put(completionKey, event);
      return true;
    });
  }

  async hasEvent(jobId, eventId) {
    const id = requireId(jobId, "HUB_JOB_ID_REQUIRED");
    const event = requireId(eventId, "HUB_EVENT_ID_REQUIRED");
    return (await this.storage.get(EVENT_KEY_PREFIX + id + ":" + encodeURIComponent(event))) === true;
  }
}

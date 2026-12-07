const JOB_STATES = new Set(["queued", "running", "waiting_agent", "succeeded", "failed"]);
const TERMINAL_STATES = new Set(["succeeded", "failed"]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeRequest(value = {}) {
  if (!plainObject(value)) throw new TypeError("HUB_REQUEST_INVALID");
  const text = String(value.text ?? "").trim();
  if (!text) throw new TypeError("HUB_REQUEST_TEXT_REQUIRED");
  if (text.length > 30000) throw new TypeError("HUB_REQUEST_TOO_LARGE");
  const sourceMetadata = plainObject(value.metadata) ? value.metadata : {};
  const metadata = Object.fromEntries(Object.entries(sourceMetadata)
    .filter(([key, item]) => !/(?:token|secret|password|authorization|api.?key)/i.test(key)
      && (item === null || ["string", "number", "boolean"].includes(typeof item)))
    .slice(0, 30));
  return Object.freeze({
    text,
    channel: String(value.channel || "api").slice(0, 40),
    actorId: value.actorId == null ? null : String(value.actorId).slice(0, 160),
    conversationId: value.conversationId == null ? null : String(value.conversationId).slice(0, 160),
    idempotencyKey: value.idempotencyKey == null ? null : String(value.idempotencyKey).slice(0, 200),
    metadata: Object.freeze({ ...metadata })
  });
}

function validatePlan(plan) {
  if (!plainObject(plan) || typeof plan.intent !== "string" || !plan.intent
    || typeof plan.route !== "string" || !plan.route
    || typeof plan.provider !== "string" || !plan.provider) {
    throw fail("HUB_PLAN_INVALID");
  }
  return plan;
}

function normalizeOutput(value) {
  if (!plainObject(value)) throw fail("HUB_AGENT_OUTPUT_INVALID");
  const artifacts = Array.isArray(value.artifacts) ? value.artifacts.slice(0, 30).map(item => {
    if (!plainObject(item) || !String(item.name || "").trim()) throw fail("HUB_ARTIFACT_METADATA_INVALID");
    return Object.freeze({
      name: String(item.name).slice(0, 180),
      mimeType: String(item.mimeType || "application/octet-stream").slice(0, 120),
      size: Number.isFinite(Number(item.size)) && Number(item.size) >= 0 ? Number(item.size) : null,
      uri: item.uri == null ? null : String(item.uri).slice(0, 2000),
      sha256: item.sha256 == null ? null : String(item.sha256).slice(0, 128)
    });
  }) : [];
  return Object.freeze({
    text: String(value.text || "").slice(0, 30000),
    artifacts: Object.freeze(artifacts),
    summary: String(value.summary || "").slice(0, 2000)
  });
}

function assertJobStore(store) {
  const required = ["createOrGet", "get", "update", "claimRun", "completeOnce"];
  if (!store || required.some(name => typeof store[name] !== "function")) {
    throw new TypeError("HUB_JOB_STORE_CONTRACT_INVALID");
  }
}

function assertAgentRegistry(registry) {
  if (!registry || typeof registry.get !== "function") {
    throw new TypeError("HUB_AGENT_REGISTRY_CONTRACT_INVALID");
  }
}

/**
 * Transport-neutral SYNORA execution kernel.
 * No Telegram, Cloudflare, GitHub or provider SDK code belongs in this module.
 */
export function createHubKernel({
  planner,
  agents,
  jobs,
  createId = () => crypto.randomUUID(),
  clock = () => Date.now()
} = {}) {
  if (!planner || typeof planner.plan !== "function") throw new TypeError("HUB_PLANNER_CONTRACT_INVALID");
  assertAgentRegistry(agents);
  assertJobStore(jobs);

  async function getJob(jobId) {
    const job = await jobs.get(String(jobId || ""));
    if (!job) throw fail("HUB_JOB_NOT_FOUND");
    return job;
  }

  return Object.freeze({
    async submit(value) {
      const request = normalizeRequest(value);
      const plan = validatePlan(await planner.plan(request));
      const agent = await agents.get(plan.provider);
      if (!agent || typeof agent.start !== "function") throw fail("HUB_AGENT_UNAVAILABLE");
      const required = Array.isArray(plan.requiredCapabilities) ? plan.requiredCapabilities : [];
      const capabilities = Array.isArray(agent.capabilities) ? agent.capabilities : [];
      if (required.some(capability => !capabilities.includes(capability))) {
        throw fail("HUB_AGENT_CAPABILITY_MISMATCH");
      }

      const now = Number(clock());
      const job = {
        id: String(createId()),
        schemaVersion: 1,
        status: "queued",
        createdAt: now,
        updatedAt: now,
        request,
        plan,
        agentId: String(agent.id || plan.provider),
        externalTaskId: null,
        output: null,
        error: null
      };
      const stored = await jobs.createOrGet(job);
      if (stored?.job) return { job: stored.job, duplicate: stored.duplicate === true };
      return { job: stored || job, duplicate: false };
    },

    async run(jobId) {
      const before = await getJob(jobId);
      if (TERMINAL_STATES.has(before.status) || before.status === "waiting_agent") {
        return { job: before, skipped: true };
      }
      const claimed = await jobs.claimRun(before.id);
      if (!claimed) return { job: await getJob(before.id), skipped: true };

      const job = await getJob(before.id);
      const agent = await agents.get(job.agentId);
      if (!agent || typeof agent.start !== "function") {
        const failed = await jobs.update(job.id, {
          status: "failed", error: { code: "HUB_AGENT_UNAVAILABLE" }, updatedAt: Number(clock())
        });
        return { job: failed, skipped: false };
      }

      try {
        const result = await agent.start({ job, request: job.request, plan: job.plan });
        if (result?.status === "pending") {
          if (!String(result.externalTaskId || "").trim()) throw fail("HUB_EXTERNAL_TASK_ID_REQUIRED");
          const updated = await jobs.update(job.id, {
            status: "waiting_agent",
            externalTaskId: String(result.externalTaskId).slice(0, 200),
            updatedAt: Number(clock())
          });
          return { job: updated, skipped: false };
        }
        if (result?.status !== "completed") throw fail("HUB_AGENT_RESULT_STATE_INVALID");
        const output = normalizeOutput(result.output || {});
        const updated = await jobs.update(job.id, {
          status: "succeeded", output, error: null, updatedAt: Number(clock())
        });
        return { job: updated, skipped: false };
      } catch (error) {
        const code = String(error?.code || "HUB_AGENT_EXECUTION_FAILED").slice(0, 120);
        const updated = await jobs.update(job.id, {
          status: "failed", error: { code }, updatedAt: Number(clock())
        });
        return { job: updated, skipped: false };
      }
    },

    async complete(jobId, { eventId, output } = {}) {
      const job = await getJob(jobId);
      const key = String(eventId || "").trim();
      if (!key) throw fail("HUB_EVENT_ID_REQUIRED");
      const normalized = normalizeOutput(output || {});
      const result = await jobs.completeOnce(job.id, key, {
        status: "succeeded", output: normalized, error: null, updatedAt: Number(clock())
      });
      if (!result || !result.job) throw fail("HUB_COMPLETION_STORE_CONTRACT_INVALID");
      return { job: result.job, duplicate: result.duplicate === true };
    },

    /** Poll an asynchronous agent and atomically settle the existing job. */
    async refresh(jobId) {
      const job = await getJob(jobId);
      if (job.status !== "waiting_agent") return { job, skipped: true };
      const agent = await agents.get(job.agentId);
      if (!agent || typeof agent.inspect !== "function") throw fail("HUB_AGENT_INSPECT_UNAVAILABLE");
      const state = await agent.inspect(job.externalTaskId);
      if (!state || !["pending", "completed", "failed"].includes(state.status)) {
        throw fail("HUB_AGENT_INSPECTION_RESULT_INVALID");
      }
      if (state.status === "pending") return { job, pending: true };
      const eventId = "agent:" + String(job.agentId) + ":" + String(job.externalTaskId) + ":" + state.status;
      const patch = state.status === "completed"
        ? { status: "succeeded", output: normalizeOutput(state.output || {}), error: null, updatedAt: Number(clock()) }
        : { status: "failed", output: null, error: { code: String(state.error?.code || "HUB_AGENT_TASK_FAILED").slice(0, 120) }, updatedAt: Number(clock()) };
      const result = await jobs.completeOnce(job.id, eventId, patch);
      if (!result || !result.job) throw fail("HUB_COMPLETION_STORE_CONTRACT_INVALID");
      return { job: result.job, duplicate: result.duplicate === true, pending: false };
    },

    async get(jobId) {
      return getJob(jobId);
    }
  });
}

export const HUB_JOB_STATES = Object.freeze([...JOB_STATES]);

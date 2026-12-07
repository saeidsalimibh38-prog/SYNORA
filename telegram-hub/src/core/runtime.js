import { createHubKernel } from "./kernel.js";
import { createDurableJobStore } from "./durable-job-store-client.js";
import { createHubAgentRegistry } from "./agents.js";
import { planCoreRequest } from "./index.js";
import { listProviders } from "../providers.js";

/**
 * Builds an owner-scoped runtime. The planner selects a compatible executor:
 * Manus for asynchronous build/media work, or an available text provider for
 * ordinary conversation and informational requests.
 */
export function createHubRuntime(env, ownerId, {
  jobs = null,
  agents = null,
  planner = null,
  manus = {},
  generate,
  createId,
  clock
} = {}) {
  const jobStore = jobs || createDurableJobStore(env?.HUB_JOBS, ownerId);
  const registry = agents || createHubAgentRegistry(env, {
    manus,
    ...(typeof generate === "function" ? { generate } : {})
  });
  const requestPlanner = planner || {
    async plan(request) {
      const plan = planCoreRequest({
        text: request.text,
        selectedProvider: "auto",
        providers: listProviders(env),
        context: { channel: request.channel || "unknown" }
      });
      if (!["manus", "gemini", "groq", "openrouter"].includes(plan.route)) {
        const error = new Error("HUB_ROUTE_NOT_AGENT_EXECUTABLE");
        error.code = "HUB_ROUTE_NOT_AGENT_EXECUTABLE";
        throw error;
      }
      return plan;
    }
  };
  const kernel = createHubKernel({
    planner: requestPlanner,
    agents: registry,
    jobs: jobStore,
    ...(typeof createId === "function" ? { createId } : {}),
    ...(typeof clock === "function" ? { clock } : {})
  });
  return Object.freeze({ jobs: jobStore, agents: registry, kernel });
}

import { createHubKernel } from "./kernel.js";
import { createDurableJobStore } from "./durable-job-store-client.js";
import { createHubAgentRegistry } from "./agents.js";
import { planCoreRequest } from "./index.js";
import { listProviders } from "../providers.js";

/**
 * Builds an owner-scoped runtime for the Preview hub.
 * The planner may select any existing route, but this first execution adapter
 * deliberately starts only Manus agent jobs; text-provider routing remains
 * on the existing transport until its own adapter is implemented.
 */
export function createHubRuntime(env, ownerId, {
  jobs = null,
  agents = null,
  planner = null,
  manus = {},
  createId,
  clock
} = {}) {
  const jobStore = jobs || createDurableJobStore(env?.HUB_JOBS, ownerId);
  const registry = agents || createHubAgentRegistry(env, { manus });
  const requestPlanner = planner || {
    async plan(request) {
      const plan = planCoreRequest({
        text: request.text,
        selectedProvider: "auto",
        providers: listProviders(env),
        context: { channel: request.channel || "unknown" }
      });
      if (plan.route !== "manus") {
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

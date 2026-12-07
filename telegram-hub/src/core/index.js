import { planRequest } from "../orchestrator.js";
import { createCoreInput, validateCoreOutput } from "./contracts.js";
import { createExecutionPlan } from "./coordinator.js";

export { createCoreInput, validateCoreOutput } from "./contracts.js";
export { createWorkspaceGateway } from "./workspace.js";
export { resolveProjectForRequest, buildExecutionWorkflow } from "../orchestrator.js";
import { buildExecutionWorkflow } from "../orchestrator.js";

const EXECUTABLE_ROUTES = new Set(["github", "manus", "gemini", "groq", "openrouter"]);

/** Prepare the canonical execution envelope without changing provider dispatch. */
export function prepareCoreExecution(plan, { request = "", agents = [] } = {}) {
  const validated = validateCoreOutput(plan);
  if (!EXECUTABLE_ROUTES.has(validated.route)) {
    throw new TypeError("Core plan contains an unsupported execution route.");
  }
  const expectedOutputs = Array.isArray(validated.expectedOutputs) ? validated.expectedOutputs : [];
  const workflow = buildExecutionWorkflow({
    intent: validated.intent,
    route: validated.route,
    expectedOutputs
  });
  const coordinatorIntent = validated.intent === "project.continue" && validated.route !== "manus" ? "conversation"
    : ["project.continue", "project.start"].includes(validated.intent) ? "project.build"
    : validated.intent === "document.analyze" ? "knowledge" : validated.intent;
  const coordinator = createExecutionPlan({
    request: request || validated.intent,
    intent: coordinatorIntent,
    route: validated.route,
    expectedOutputs,
    agents
  });
  return {
    ...validated,
    execution: { ...validated.execution, workflow, coordinator }
  };
}

/**
 * Stable, transport-neutral Core entry point.
 * The current planner remains the source of routing behavior during migration.
 */
export function planCoreRequest(value = {}) {
  const input = createCoreInput(value);
  return validateCoreOutput(planRequest(input));
}
\nexport { createHubPollScheduler, HUB_POLL_SCHEDULER_DEFAULTS } from "./poll-scheduler.js";\n
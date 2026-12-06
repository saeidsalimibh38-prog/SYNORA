import { planRequest } from "../orchestrator.js";
import { createCoreInput, validateCoreOutput } from "./contracts.js";

export { createCoreInput, validateCoreOutput } from "./contracts.js";
export { resolveProjectForRequest, buildExecutionWorkflow } from "../orchestrator.js";

/**
 * Stable, transport-neutral Core entry point.
 * The current planner remains the source of routing behavior during migration.
 */
export function planCoreRequest(value = {}) {
  const input = createCoreInput(value);
  return validateCoreOutput(planRequest(input));
}

// Stable application-core entry point.
// Keep Telegram transport code outside this boundary. The planner remains
// deterministic and provider-independent; this facade preserves its existing
// implementation while callers migrate incrementally.
export {
  planRequest,
  resolveProjectForRequest,
  buildExecutionWorkflow
} from "../orchestrator.js";

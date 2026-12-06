export const MAX_SELF_CORRECTION_ATTEMPTS = 2;

function clean(value, max = 240) {
  return String(value || "").replace(/[\\r\\n]+/g, " ").trim().slice(0, max);
}

export function shouldRequestSelfCorrection(report, attempts = 0, maxAttempts = MAX_SELF_CORRECTION_ATTEMPTS) {
  return Boolean(report && report.status !== "passed"
    && Number.isInteger(Number(attempts))
    && Number(attempts) < maxAttempts);
}

export function buildSelfCorrectionPrompt({ request, report, attempt, maxAttempts = MAX_SELF_CORRECTION_ATTEMPTS } = {}) {
  const warnings = Array.isArray(report?.warnings) ? report.warnings.slice(0, 10).map(item => clean(item)) : [];
  const failedChecks = Object.entries(report?.checks || {})
    .filter(([, passed]) => passed !== true)
    .slice(0, 12)
    .map(([name]) => name);
  return [
    "SYNORA SELF-CORRECTION REQUEST",
    "This is a continuation of the existing task. Do not create a new task.",
    "Correction attempt: " + Number(attempt || 1) + " of " + maxAttempts,
    "",
    "ORIGINAL USER REQUEST:",
    String(request || "").slice(0, 10000),
    "",
    "QUALITY REPORT:",
    "Status: " + clean(report?.status || "warning", 30),
    "Warnings:",
    ...(warnings.length ? warnings.map(item => "- " + item) : ["- No detailed warning was supplied."]),
    "Failed checks:",
    ...(failedChecks.length ? failedChecks.map(item => "- " + item) : ["- Review the report and identify the missing evidence."]),
    "",
    "REQUIRED ACTION:",
    "1. Correct the actual deliverable and address every listed quality issue.",
    "2. Preserve all original user requirements; do not replace the requested project with an explanation.",
    "3. Re-run relevant checks/builds where possible and report only checks actually performed.",
    "4. Attach the corrected, real output files to this same task. Do not send only links or claim success without evidence.",
    "5. If an issue cannot be corrected, explain the exact blocker instead of fabricating a passing result.",
    "SYNORA will re-validate the next stopped result before delivering files."
  ].join("\n");
}

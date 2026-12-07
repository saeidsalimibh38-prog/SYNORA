export const MAX_SELF_CORRECTION_ATTEMPTS = 2;

function clean(value, max = 240) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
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
  const schemaFailure = warnings.some(item => /ARTIFACT_JSON_SCHEMA_INVALID|فیلد الزامی|test[.]json/i.test(item));
  const schemaGuidance = schemaFailure ? [
    "DETERMINISTIC JSON SCHEMA REPAIR:",
    "- Include a root-level file named exactly test.json inside the ZIP.",
    "- test.json must be valid UTF-8 JSON whose root is one JSON object, not an array or text block.",
    "- For an ordinary requested ZIP, required non-empty keys are project, test, and status; preserve additional keys explicitly requested by the user.",
    "- Do not add a version key to an ordinary test.json unless the user requested it.",
    "- Only a ZIP whose filename or test name identifies a Self-Correction proof requires the additional non-empty version key.",
    "- For a Self-Correction proof, set status to the exact string completed and make test identify the self-correction proof.",
    "- Re-open and parse test.json, then inspect the ZIP and confirm the file is present before attaching the corrected archive."
  ] : [];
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
    ...(report?.artifactReview ? [
      "INDEPENDENT CONTENT REVIEW:",
      "Decision: " + clean(report.artifactReview.decision || report.artifactReview.status, 50),
      "Summary: " + clean(report.artifactReview.summary, 700),
      ...(Array.isArray(report.artifactReview.findings) ? report.artifactReview.findings.slice(0, 10).map(item =>
        "- [" + clean(item.severity, 20) + "] " + clean(item.file, 100) + ": " + clean(item.issue, 400)
        + (item.requiredChange ? " | Required change: " + clean(item.requiredChange, 400) : "")) : [])
    ] : []),
    "",
    ...schemaGuidance,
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


export async function requestSelfCorrection({
  request,
  taskId,
  report,
  attempts = 0,
  claimCorrection,
  sendCorrection,
  markRequested,
  markReview
} = {}) {
  if (!shouldRequestSelfCorrection(report, attempts)) {
    return { requested: false, reason: "quality_passed_or_limit_reached" };
  }
  const claim = await claimCorrection();
  if (!claim?.acquired) return { requested: false, reason: "claim_not_acquired", claim };

  const attempt = Number(claim.correction?.attempts) || Number(attempts) + 1;
  const prompt = buildSelfCorrectionPrompt({ request, report, attempt });
  let handoffAccepted = false;
  try {
    await sendCorrection(taskId, prompt);
    handoffAccepted = true;
    await markRequested((Array.isArray(report?.warnings) ? report.warnings : []).join(" | "));
    return { requested: true, attempt, claim };
  } catch (error) {
    const code = handoffAccepted
      ? "MANUS_CORRECTION_SENT_STATE_UPDATE_FAILED"
      : "MANUS_CORRECTION_SEND_UNCERTAIN";
    const detail = code + ": " + String(error?.code || error?.message || "unknown").slice(0, 140);
    await markReview(detail).catch(() => {});
    const wrapped = new Error(detail);
    wrapped.code = code;
    wrapped.correctionSent = handoffAccepted;
    throw wrapped;
  }
}

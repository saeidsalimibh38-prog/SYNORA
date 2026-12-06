const MAX_REQUEST_LENGTH = 12000;

export function buildManusProjectPrompt(request, plan = {}) {
  const text = String(request || "").trim();
  if (!text) throw new TypeError("A non-empty project request is required.");
  if (text.length > MAX_REQUEST_LENGTH) throw new RangeError("Project request is too long.");

  const intent = String(plan.intent || "");
  if (intent !== "project.build") return text;

  return [
    "SYNORA PROJECT EXECUTION BRIEF",
    "",
    "USER REQUEST (preserve the user's intent and requirements):",
    text,
    "",
    "SYNORA EXECUTION WORKFLOW:",
    ...(Array.isArray(plan.execution?.workflow?.steps) ? plan.execution.workflow.steps.map(step => "- " + step.order + ". " + step.title + " — " + step.goal) : []),
    "",
    "EXPECTED OUTPUTS:",
    ...(Array.isArray(plan.expectedOutputs) ? plan.expectedOutputs.map(output => "- " + output) : ["- source_project"]),
    "",
    "EXECUTION RULES:",
    "1. Execute the project; do not respond with only a tutorial, proposal, pseudocode, or a list of instructions.",
    "2. First infer the deliverable, platform, core features, and acceptance criteria from the request. Make sensible, clearly documented assumptions for non-blocking details. Ask the user only when a missing decision blocks implementation or could materially change the result.",
    "3. Create the actual project files in your task workspace. Use a coherent, maintainable structure and include a README with setup, build, and run instructions.",
    "4. Run relevant available checks, tests, and builds. Report exactly what ran and its real result; never claim a test or build passed if it was not executed.",
    "5. For Android requests, provide the complete source project and attempt a real APK build when the available environment supports it. If the build cannot be completed, explain the exact blocker and do not fabricate an APK.",
    "6. Attach the actual deliverables to the final task result. Prefer a ZIP of the complete source project, plus separately built artifacts where applicable. Include concise build/test notes.",
    "7. Do not deploy, publish, spend money, create external accounts, or modify unrelated repositories, production services, secrets, or cloud settings unless the user explicitly authorizes that action.",
    "8. Before finishing, verify that each claimed output exists, is non-empty, and has the correct file format. Summarize completed work, remaining limitations, and the exact attached filenames.",
    "9. Report the result of each workflow stage separately (completed, blocked, or not run). Do not mark a stage completed unless you actually performed and checked it."
  ].join("\n");
}

const MAX_REQUEST_LENGTH = 12000;

export function isProjectExecutionIntent(intent) {
  return ["project.build", "project.start", "project.continue"].includes(String(intent || ""));
}

export function buildManusProjectPrompt(request, plan = {}, workspaceProject = null, linkedProject = null) {
  const text = String(request || "").trim();
  if (!text) throw new TypeError("A non-empty project request is required.");
  if (text.length > MAX_REQUEST_LENGTH) throw new RangeError("Project request is too long.");

  const intent = String(plan.intent || "");
  if (!["project.build", "project.start", "project.continue"].includes(intent)) return text;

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
    ...(linkedProject?.githubRepo && linkedProject?.githubBranch ? [
      "LINKED GITHUB PROJECT TARGET (user-configured reference):",
      "- Repository: " + String(linkedProject.githubRepo).slice(0, 200),
      "- Branch: " + String(linkedProject.githubBranch).slice(0, 200),
      "- Repository URL: https://github.com/" + String(linkedProject.githubRepo).slice(0, 200),
      "- Target branch URL: " + String(linkedProject.githubUrl || ("https://github.com/" + linkedProject.githubRepo + "/tree/" + linkedProject.githubBranch)).slice(0, 500),
      "- Default branch: " + String(linkedProject.githubDefaultBranch || "unknown").slice(0, 200),
      "- Reference verified at: " + (Number(linkedProject.githubVerifiedAt) > 0 ? new Date(Number(linkedProject.githubVerifiedAt)).toISOString() : "not recorded"),
      "",
      "GITHUB ACCESS AND WRITE-BACK RULES:",
      "This repository and branch are the user's intended project target. First verify that GitHub access is actually available in your environment. Use the exact repository and branch above; do not silently switch to another repository or branch.",
      "A repository reference stored by SYNORA is not proof that you have read or write permission. If you cannot inspect the repository, say so and request the minimum required access rather than pretending you inspected it.",
      "Do not push commits, open pull requests, change branch protection, modify repository settings, or deploy without explicit user authorization. If write access is unavailable or not authorized, create and verify deliverables in your task workspace and report that they have not been written back to GitHub.",
      ""
    ] : []),
    ...(workspaceProject ? [
      "EXISTING SYNORA WORKSPACE PROJECT (READ-ONLY REFERENCE):",
      "- Repository: " + String(workspaceProject.repository || "saeidsalimibh38-prog/SYNORA"),
      "- Branch: " + String(workspaceProject.branch || "synora-workspace"),
      "- Project path: " + String(workspaceProject.path || ""),
      "- Project ID: " + String(workspaceProject.project_id || ""),
      "- Name: " + String(workspaceProject.name || ""),
      "- Status: " + String(workspaceProject.status || "unknown"),
      "- Summary: " + String(workspaceProject.summary || "").slice(0, 1800),
      "- Entry points: " + (Array.isArray(workspaceProject.entry_points) ? workspaceProject.entry_points.join(", ") : ""),
      "- Last test record: " + (workspaceProject.test_record ? [workspaceProject.test_record.status, workspaceProject.test_record.command, workspaceProject.test_record.result].filter(Boolean).join(" — ").slice(0, 900) : "not recorded"),
      "",
      "CURRENT README (reference only):",
      String(workspaceProject.readme || "No README available.").slice(0, 9000),
      "",
      "WORKSPACE ACCESS LIMITATION:",
      "The Manus agent's Workspace context is read-only; do not claim that you personally committed or pushed changes. After the task finishes, SYNORA may archive quality-approved attached deliverables to the synora-workspace branch through its own restricted write-back service. Only report GitHub persistence if SYNORA confirms it in the final handoff; otherwise state that the files remain in the task workspace."
    ] : []),
    "",
    ...(intent === "project.continue" ? [
      "EXISTING PROJECT CONTINUATION:",
      "1. Continue the existing project in this same task; do not restart it or create a parallel replacement.",
      "2. Inspect the current project files and preserve working features, architecture, naming, and established conventions.",
      "3. Implement the new request as an incremental change. Update related tests and documentation where needed.",
      "4. If the requested change conflicts with an existing design decision, explain the conflict and choose the smallest safe change.",
      ""
    ] : []),
    "EXECUTION RULES:",
    ...(/(?:\\.zip\\b|\\bzip\\b|فایل\\s+فشرده|آرشیو)/i.test(text) ? [
      "BINARY ZIP DELIVERY REQUIREMENT:",
      "The requested ZIP is a binary deliverable, not a filename or textual description. Create the actual .zip archive in the task workspace using an available archive tool or runtime.",
      "Place the requested files inside the archive with exact filenames and content/schema requested by the user. Do not invent extra JSON fields or change requested values.",
      "Inspect the completed archive, list its entries, extract the requested files, and verify their contents before finishing.",
      "Attach the actual ZIP file to the final Manus task response as a downloadable file attachment. A code block, base64 text, markdown link, or statement that the ZIP was created does not count as an attachment.",
      "If the runtime cannot create or attach a binary ZIP, explicitly report that limitation and do not claim the file exists."
    ] : []),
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

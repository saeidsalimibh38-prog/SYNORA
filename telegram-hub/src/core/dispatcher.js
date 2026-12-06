const MAX_OUTPUT = 8000;

function taskPrompt(request, task) {
  return [
    "You are a specialist agent working for SYNORA.",
    "Return a concise, actionable result for your assigned role.",
    "Do not claim to have edited files, run tests, or built artifacts.",
    "USER REQUEST:",
    String(request || "").slice(0, 12000),
    "YOUR ROLE: " + task.role,
    "TASK: " + task.title,
    task.role === "architecture"
      ? "Produce an implementation blueprint: architecture, components, file structure, key decisions, and acceptance criteria."
      : "Independently critique the likely implementation: identify missing requirements, risks, edge cases, and test/acceptance criteria.",
    "Return plain text with clear headings."
  ].join("\n\n");
}

/**
 * Executes the independent review group concurrently. Provider calls are made
 * only when this function is explicitly invoked by the project execution path.
 * Failed optional reviewers are recorded as skipped; the primary builder still
 * receives the original request and any successful review output.
 */
export async function dispatchReviewGroup({ job, coordinator, gateway, updateTask }) {
  if (!job?.id || !coordinator || !Array.isArray(coordinator.tasks)
    || !gateway || typeof gateway.generateText !== "function"
    || typeof updateTask !== "function") {
    throw new TypeError("Dispatcher dependencies are incomplete.");
  }
  const group = Array.isArray(coordinator.parallelGroups) ? coordinator.parallelGroups[1] : [];
  const selected = coordinator.tasks.filter(task => group.includes(task.id));
  const results = await Promise.all(selected.map(async task => {
    if (!task.executor || task.executor === "synora") {
      await updateTask(task.id, "skipped", "عامل مستقل آماده نیست؛ مرحله توسط مسیر اصلی ادامه می‌یابد.");
      return { taskId: task.id, status: "skipped", output: "" };
    }
    await updateTask(task.id, "running", "عامل مستقل شروع به بررسی کرد.");
    try {
      const response = await gateway.generateText(task.executor, taskPrompt(job.text, task), [], null);
      const output = String(response?.text || "").trim().slice(0, MAX_OUTPUT);
      if (!output) throw new Error("EMPTY_AGENT_OUTPUT");
      await updateTask(task.id, "completed", "خروجی عامل دریافت و در Task Ledger ذخیره شد.", output);
      return { taskId: task.id, status: "completed", provider: response.provider || task.executor, output };
    } catch (error) {
      const reason = String(error?.code || error?.message || "AGENT_REVIEW_FAILED").slice(0, 160);
      await updateTask(task.id, "skipped", "بررسی اختیاری انجام نشد: " + reason);
      return { taskId: task.id, status: "skipped", output: "", error: reason };
    }
  }));
  const brief = results.filter(item => item.status === "completed")
    .map(item => {
      const task = selected.find(candidate => candidate.id === item.taskId);
      return "### " + (task?.title || item.taskId) + " (" + item.provider + ")\n" + item.output;
    }).join("\n\n");
  return { results, brief, completed: results.filter(item => item.status === "completed").length,
    skipped: results.filter(item => item.status === "skipped").length };
}

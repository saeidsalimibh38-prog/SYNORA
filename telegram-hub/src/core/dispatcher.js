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
  const selected = coordinator.tasks.filter(task => group.includes(task.id)
    && ["architecture", "independent_review"].includes(task.role));

  // Reviewer execution remains parallel, but coordinator state transitions
  // must be serialized. Each Durable Object update is a read-modify-write;
  // concurrent updates can otherwise overwrite a sibling task's status and
  // leave a dependency unexpectedly in "planned".
  let updateQueue = Promise.resolve();
  const persistTaskUpdate = (...args) => {
    const pending = updateQueue.then(() => updateTask(...args)).then(() => true).catch(() => false);
    updateQueue = pending.then(() => {});
    return pending;
  };

  const results = await Promise.all(selected.map(async task => {
    if (!task.executor || task.executor === "synora") {
      await persistTaskUpdate(task.id, "skipped", "عامل مستقل آماده نیست؛ مرحله توسط مسیر اصلی ادامه می‌یابد.");
      return { taskId: task.id, status: "skipped", output: "" };
    }
    await persistTaskUpdate(task.id, "running", "عامل مستقل شروع به بررسی کرد.");
    try {
      const response = await gateway.generateText(task.executor, taskPrompt(job.text, task), [], null);
      const output = String(response?.text || "").trim().slice(0, MAX_OUTPUT);
      if (!output) throw new Error("EMPTY_AGENT_OUTPUT");
      await persistTaskUpdate(task.id, "completed", "خروجی عامل دریافت و در Task Ledger ذخیره شد.", output);
      return { taskId: task.id, status: "completed", provider: response.provider || task.executor, output };
    } catch (error) {
      const reason = String(error?.code || error?.message || "AGENT_REVIEW_FAILED").slice(0, 160);
      await persistTaskUpdate(task.id, "skipped", "بررسی اختیاری انجام نشد: " + reason);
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

/**
 * Reviews a completed text response with a different configured provider.
 * If no genuinely different provider is available, the task is explicitly
 * skipped; the primary model is never asked to review its own answer.
 */
export async function dispatchIndependentResponseReview({
  job, coordinator, primaryProvider, response, gateway, updateTask
} = {}) {
  const task = coordinator?.tasks?.find(item => item.id === "independent_review");
  if (!task) return { status: "not_required", provider: "", output: "" };
  const executor = String(task.executor || "");
  if (!executor || executor === "synora" || executor === primaryProvider) {
    const detail = "عامل مستقلِ متفاوت و آماده‌ای وجود ندارد؛ بازبینی اجرا نشد.";
    await updateTask(task.id, "skipped", detail);
    return { status: "skipped", provider: "", output: "", detail };
  }
  await updateTask(task.id, "running", "عامل دوم در حال بررسی پاسخ تولیدشده است.");
  const prompt = [
    "SYNORA INDEPENDENT RESPONSE REVIEW",
    "You are a reviewer, not the response author. Review the answer independently.",
    "Do not assume the answer is correct. Identify omissions, contradictions, unsupported factual claims, and claims that need current sources.",
    "Do not claim external fact-checking, browsing, or tool execution unless you actually performed it.",
    "End with one clear assessment: no major issue found / concerns found / insufficient evidence.",
    "",
    "ORIGINAL USER REQUEST:",
    String(job?.text || "").slice(0, 10000),
    "",
    "RESPONSE TO REVIEW:",
    String(response || "").slice(0, 10000),
    "",
    "Return concise findings and specific corrections. Plain text only."
  ].join("\n");
  try {
    const result = await gateway.generateText(executor, prompt, [], null);
    const output = String(result?.text || "").trim().slice(0, MAX_OUTPUT);
    if (!output) throw new Error("EMPTY_INDEPENDENT_REVIEW");
    const provider = String(result.provider || executor);
    const model = String(result.model || "");
    await updateTask(task.id, "completed", "بازبینی مستقل دریافت و در Ledger ثبت شد.", output);
    return { status: "completed", provider, model, output, detail: "A different configured provider reviewed the primary response." };
  } catch (error) {
    const detail = "بازبینی مستقل انجام نشد: " + String(error?.code || error?.message || "INDEPENDENT_REVIEW_FAILED").slice(0, 150);
    await updateTask(task.id, "skipped", detail);
    return { status: "skipped", provider: "", output: "", detail };
  }
}

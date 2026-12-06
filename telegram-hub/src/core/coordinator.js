const TEXT_AGENT_PRIORITY = Object.freeze(["gemini", "groq", "openrouter", "deepseek", "grok", "chatgpt", "claude"]);

function eligibleTextAgents(agents) {
  const values = Array.isArray(agents) ? agents : [];
  return values
    .filter(agent => agent && agent.available === true
      && agent.id && agent.id !== "manus"
      && Array.isArray(agent.capabilities)
      && agent.capabilities.includes("text.generate"))
    .sort((a, b) => {
      const ai = TEXT_AGENT_PRIORITY.indexOf(a.id);
      const bi = TEXT_AGENT_PRIORITY.indexOf(b.id);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
        || String(a.id).localeCompare(String(b.id));
    });
}

function task(id, title, role, executor, dependencies, requiredCapabilities = []) {
  return Object.freeze({
    id, title, role, executor,
    dependencies: Object.freeze([...dependencies]),
    requiredCapabilities: Object.freeze([...requiredCapabilities]),
    status: "planned",
    dispatchState: "not_dispatched"
  });
}

/**
 * Builds a deterministic task DAG. This is planning-only: it never invokes
 * providers, creates Manus tasks, sends Telegram messages, or mutates storage.
 */
export function createExecutionPlan({
  request,
  intent = "conversation",
  route = "manus",
  expectedOutputs = [],
  agents = []
} = {}) {
  const text = String(request || "").trim();
  if (!text) throw new TypeError("A non-empty request is required.");
  if (!["conversation", "knowledge", "research", "project.build", "media.create"].includes(intent)) {
    throw new TypeError("Unsupported execution intent.");
  }
  if (!["manus", "gemini", "groq", "openrouter", "github"].includes(route)) {
    throw new TypeError("Unsupported execution route.");
  }
  if (!Array.isArray(expectedOutputs) || !expectedOutputs.every(value => typeof value === "string")) {
    throw new TypeError("Expected outputs must be an array of strings.");
  }

  const textAgents = eligibleTextAgents(agents);
  const primaryReviewer = textAgents[0]?.id || "synora";
  const secondaryReviewer = textAgents[1]?.id || "synora";
  const tasks = [
    task("analyze", "Analyze request", "requirements_analysis", "synora", [])
  ];

  if (intent === "project.build") {
    tasks.push(
      task("architecture", "Prepare implementation plan", "architecture", primaryReviewer, ["analyze"], ["text.generate"]),
      task("independent_review", "Review plan and acceptance criteria", "independent_review", secondaryReviewer, ["analyze"], ["text.generate"]),
      task("implement", "Build requested project", "implementation", route === "github" ? "human_github_review" : route,
        route === "github" ? ["architecture", "independent_review", "approval"] : ["architecture", "independent_review"],
        ["project.build"]),
    );
    if (route === "github") {
      tasks.push(task("approval", "Wait for explicit owner approval", "human_approval", "human",
        ["architecture", "independent_review"], ["human.approval"]));
    }
    tasks.push(
      task("verify", "Verify source and requested artifacts", "quality_assurance", "synora", ["implement"], ["artifact.verify"]),
      task("deliver", "Deliver verified result", "delivery", "synora", ["verify"], ["telegram.deliver"])
    );
  } else if (intent === "research") {
    tasks.push(
      task("research", "Collect evidence and sources", "research", primaryReviewer, ["analyze"], ["text.generate"]),
      task("synthesize", "Synthesize findings", "synthesis", "synora", ["research"], ["response.synthesize"]),
      task("verify", "Check completeness and source coverage", "quality_assurance", "synora", ["synthesize"], ["response.verify"]),
      task("deliver", "Deliver research response", "delivery", "synora", ["verify"], ["telegram.deliver"])
    );
  } else if (intent === "media.create") {
    tasks.push(
      task("generate", "Generate requested media", "media_generation", route, ["analyze"], ["media.generate"]),
      task("verify", "Validate media file", "quality_assurance", "synora", ["generate"], ["artifact.verify"]),
      task("deliver", "Deliver verified media", "delivery", "synora", ["verify"], ["telegram.deliver"])
    );
  } else {
    const needsIndependentReview = intent === "research"
      || (intent === "knowledge" && /(?:مستقل|فنی|معماری|ارزیابی|ممیزی|تحقیق|مقایسه|independent|technical|architecture|audit|research|review)/i.test(text));
    const independentReviewer = textAgents.find(agent => agent.id !== route)?.id || "synora";
    tasks.push(task("respond", "Prepare response", "response_generation", route, ["analyze"], ["text.generate"]));
    if (needsIndependentReview) {
      tasks.push(task("independent_review", "Independently review response", "independent_response_review",
        independentReviewer, ["respond"], ["text.generate"]));
    }
    const verificationDependencies = needsIndependentReview ? ["independent_review"] : ["respond"];
    tasks.push(
      task("verify", "Record response verification level", "quality_assurance", "synora", verificationDependencies, ["response.verify"]),
      task("deliver", "Deliver response", "delivery", "synora", ["verify"], ["telegram.deliver"])
    );
  }

  const groups = [];
  const completed = new Set();
  let remaining = tasks.map(item => item.id);
  while (remaining.length) {
    const ready = tasks.filter(item => remaining.includes(item.id)
      && item.dependencies.every(dependency => completed.has(dependency))).map(item => item.id);
    if (!ready.length) throw new TypeError("Execution plan contains a dependency cycle.");
    groups.push(Object.freeze(ready));
    for (const id of ready) completed.add(id);
    remaining = remaining.filter(id => !ready.includes(id));
  }

  return Object.freeze({
    version: 1,
    mode: "planning_only",
    status: "planned",
    intent,
    route,
    expectedOutputs: Object.freeze([...expectedOutputs]),
    taskCount: tasks.length,
    parallelGroups: Object.freeze(groups),
    tasks: Object.freeze(tasks)
  });
}

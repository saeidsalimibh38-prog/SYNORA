const TEXT_PROVIDERS = Object.freeze(["gemini", "openrouter"]);
const MANUS_CAPABILITIES = Object.freeze([
  "project.build", "code.execute", "files.create", "media.generate", "task.track"
]);

const PATTERNS = Object.freeze({
  media: /(?:تصویر|عکس|پوستر|لوگو|ویدئو|ویدیو|انیمیشن|صدا|موزیک|image|photo|logo|poster|video|animation|audio|music)/i,
  build: /(?:بساز|ایجاد کن|طراحی و پیاده|پیاده.?سازی|برنامه|اپلیکیشن|(?:^|\s)اپ(?:\s|$)|وب.?سایت|سایت\b|کد\b|پروژه|فایل\b|apk\b|اندروید|ربات|اسکریپت|ساخت|build|create|make|develop|implement|code\b|app\b|website|web site|android|bot\b|script|file\b|repository|repo\b)/i,
  analyze: /(?:تحلیل|بررسی|خلاصه|مقایسه|استخراج|ترجمه|توضیح|پاسخ|سؤال|سوال|متن\b|مقاله|سند|pdf\b|document|summari[sz]e|analy[sz]e|translate|explain|compare|question|answer)/i,
  research: /(?:تحقیق|جستجو|منابع|منبع|مستندات|اطلاعات به.?روز|research|find sources|documentation|latest information)/i
});

function hasCapability(provider, capability) {
  return Array.isArray(provider?.capabilities) && provider.capabilities.includes(capability);
}

function availableProvider(providers, id, capability = null) {
  return providers.find(item => item.id === id && item.available && (!capability || hasCapability(item, capability))) || null;
}

/**
 * Deterministic first-stage planner. It chooses only verified adapters and
 * returns an inspectable plan; it does not call a provider or spend quota.
 */
export function planRequest({ text, explicitBridge = false, selectedProvider = "auto", providers = [] } = {}) {
  const input = String(text || "").trim();
  if (!input) throw new TypeError("A non-empty request is required.");

  const signals = {
    media: PATTERNS.media.test(input),
    build: PATTERNS.build.test(input),
    analyze: PATTERNS.analyze.test(input),
    research: PATTERNS.research.test(input)
  };

  let intent = signals.media ? "media.create"
    : signals.build ? "project.build"
    : signals.research ? "research"
    : signals.analyze ? "knowledge"
    : "conversation";

  let route = null;
  let reason = "";
  let provider = null;

  if (explicitBridge) {
    route = "github";
    reason = "The owner explicitly requested the GitHub review bridge.";
  } else if (selectedProvider !== "auto") {
    provider = availableProvider(providers, selectedProvider);
    if (!provider) throw Object.assign(new Error("SELECTED_PROVIDER_UNAVAILABLE"), { code: "SELECTED_PROVIDER_UNAVAILABLE" });
    route = selectedProvider;
    reason = "The owner explicitly selected this available provider.";
  } else if (intent === "media.create" || intent === "project.build") {
    provider = availableProvider(providers, "manus", intent === "media.create" ? "media.generate" : "project.build");
    if (provider) {
      route = "manus";
      reason = intent === "media.create"
        ? "Media creation requires the configured agent adapter."
        : "Project creation and code execution require the configured agent adapter.";
    }
  } else {
    provider = TEXT_PROVIDERS.map(id => availableProvider(providers, id, "text.generate")).find(Boolean) || null;
    if (provider) {
      route = provider.id;
      reason = "A configured text model can handle this request without starting an agent task.";
    } else {
      provider = availableProvider(providers, "manus");
      if (provider) {
        route = "manus";
        reason = "No text model is configured; falling back to the available agent.";
      }
    }
  }

  if (!route) {
    route = "github";
    reason = "No compatible provider is currently available; route to the review inbox instead of claiming execution.";
  }

  const capabilities = route === "manus"
    ? [...MANUS_CAPABILITIES]
    : route === "github"
      ? ["github.review", "github.issue", "human.approval"]
      : route === "gemini" || route === "openrouter"
        ? ["text.generate", "document.analyze"]
        : [];

  const steps = route === "github"
    ? ["prepare_review_packet", "await_chatgpt_review", "require_explicit_approval", "dispatch_approved_work"]
    : route === "manus"
      ? ["dispatch_to_agent", "track_task", "validate_result", "deliver_artifacts"]
      : ["generate_response", "check_non_empty_result", "deliver_response"];

  return Object.freeze({
    version: 1,
    intent,
    complexity: signals.build || signals.media || signals.research ? "multi_step" : "standard",
    route,
    provider: route === "github" ? "github-bridge" : route,
    reason,
    signals,
    requiredCapabilities: capabilities,
    steps
  });
}

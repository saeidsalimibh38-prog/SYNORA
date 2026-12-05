const TEXT_PROVIDERS = Object.freeze(["gemini", "openrouter"]);
const MANUS_CAPABILITIES = Object.freeze([
  "project.build", "code.execute", "files.create", "media.generate", "task.track"
]);

const PATTERNS = Object.freeze({
  question: /^(?:(?:لطفاً|لطفا|خواهشاً|خواهشا)\s*)?(?:چطور|چگونه|چرا|چیست|یعنی چه|چه تفاوتی|فرقِ?|آیا|میشه توضیح|می\s*توانی توضیح|راهنمایی کن|how\s+(?:do|does|can|to)|why\b|what\s+is|explain\b|difference\s+between)/i,
  buildAction: /(?:بساز(?:م|ی|ید)?|ایجاد\s+کن|طراحی\s+و\s+پیاده|پیاده.?سازی\s+کن|بنویس|توسعه\s+بده|کدنویسی\s+کن|برنامه.?نویسی\s+کن|تولید\s+کن|اصلاح\s+کن|تغییر\s+بده|اضافه\s+کن|رفع\s+باگ|دیباگ\s+کن|build|create|make|develop|implement|write|generate|fix|debug|add|modify|update)/i,
  buildArtifact: /(?:اپلیکیشن|اپ(?:\s|$)|وب.?سایت|سایت|ربات|اسکریپت|apk|اندروید|برنامه|پروژه|فایل|repository|repo|website|web\s*app|mobile\s*app|android\s*app|bot|script|application|software|api|package|executable)/i,
  wantArtifact: /(?:(?:(?:می\s*خوام|می\s*خواهم|میخوام|نیاز\s+دارم|لازم\s+دارم|i\s+want|i\s+need)\s+(?:برام\s+)?(?:یک\s+|یه\s+|a\s+|an\s+)?(?:اپلیکیشن|اپ|سایت|وب.?سایت|ربات|اسکریپت|apk|برنامه|پروژه|فایل|website|app|bot|script|application))|(?:(?:یک\s+|یه\s+|a\s+|an\s+)?(?:اپلیکیشن|اپ|سایت|وب.?سایت|ربات|اسکریپت|apk|برنامه|پروژه|فایل|website|app|bot|script|application)(?:\s+[^\s]+){0,2}\s+(?:می\s*خوام|می\s*خواهم|میخوام|نیاز\s+دارم|i\s+want|i\s+need)))/i,
  codeArtifact: /(?:کد|code|function|class|component|module|api|endpoint)/i,
  mediaAction: /(?:بساز(?:م|ی|ید)?|ایجاد\s+کن|تولید\s+کن|طراحی\s+کن|generate|create|make|render|produce)/i,
  mediaArtifact: /(?:تصویر|عکس|پوستر|لوگو|ویدئو|ویدیو|انیمیشن|صدا|موزیک|image|photo|logo|poster|video|animation|audio|music)/i,
  research: /(?:تحقیق|جستجو|منابع|منبع|مستندات|اطلاعات به.?روز|research|find sources|documentation|latest information)/i,
  continuation: /(?:ادامه(?:\s*بده|\s*ش\s*بده|\s*اش\s*بده)?|همون\s+پروژه|همین\s+پروژه|پروژه\s+قبلی|روی\s+(?:همون|همین)\s+پروژه|به\s+(?:همون|این)\s+پروژه|تکمیلش\s+کن|اصلاحش\s+کن|اضافه\s+اش\s+کن|مرحله\s+بعد|ادامه\s+کار|continue|keep\s+working|same\s+project|previous\s+project|continue\s+with|add\s+to\s+(?:the\s+)?project)/i
});

function hasCapability(provider, capability) {
  return Array.isArray(provider?.capabilities) && provider.capabilities.includes(capability);
}

function availableProvider(providers, id, capability = null) {
  return providers.find(item => item.id === id && item.available && (!capability || hasCapability(item, capability))) || null;
}

function isBuildRequest(input) {
  if (PATTERNS.question.test(input)) return false;
  const hasArtifact = PATTERNS.buildArtifact.test(input);
  return (hasArtifact && PATTERNS.buildAction.test(input))
    || PATTERNS.wantArtifact.test(input)
    || (PATTERNS.codeArtifact.test(input) && PATTERNS.buildAction.test(input));
}

/**
 * Automatic intent routing. A manual provider preference may choose between
 * text models, but can never hijack build/media requests or send every message
 * to Manus. Questions about technical subjects stay on text models.
 */
export function planRequest({ text, explicitBridge = false, selectedProvider = "auto", providers = [] } = {}) {
  const input = String(text || "").trim();
  if (!input) throw new TypeError("A non-empty request is required.");

  const isMedia = !PATTERNS.question.test(input)
    && PATTERNS.mediaAction.test(input)
    && PATTERNS.mediaArtifact.test(input);
  const isBuild = !isMedia && isBuildRequest(input);
  const signals = {
    media: isMedia,
    build: isBuild,
    analyze: /(?:تحلیل|بررسی|خلاصه|مقایسه|استخراج|ترجمه|توضیح|پاسخ|سؤال|سوال|متن|مقاله|سند|pdf|document|summari[sz]e|analy[sz]e|translate|explain|compare|question|answer)/i.test(input),
    research: PATTERNS.research.test(input),
    question: PATTERNS.question.test(input)
  };

  const intent = isMedia ? "media.create"
    : isBuild ? "project.build"
    : signals.research ? "research"
    : signals.analyze || signals.question ? "knowledge"
    : "conversation";

  let route = null;
  let reason = "";
  let provider = null;

  if (explicitBridge) {
    route = "github";
    reason = "The owner explicitly requested the GitHub review bridge.";
  } else if (intent === "media.create" || intent === "project.build") {
    const required = intent === "media.create" ? "media.generate" : "project.build";
    provider = availableProvider(providers, "manus", required);
    if (provider) {
      route = "manus";
      reason = intent === "media.create"
        ? "An explicit media-generation request requires the media-capable agent."
        : "An explicit build or code-delivery request requires the project-capable agent.";
    }
  } else {
    const preferred = TEXT_PROVIDERS.includes(selectedProvider)
      ? availableProvider(providers, selectedProvider, "text.generate")
      : null;
    provider = preferred || TEXT_PROVIDERS.map(id => availableProvider(providers, id, "text.generate")).find(Boolean) || null;
    if (provider) {
      route = provider.id;
      reason = preferred
        ? "The selected text-model preference is available and this request is informational."
        : "This is an informational or technical question; use a text model rather than starting an agent task.";
    }
  }

  if (!route) {
    route = "github";
    reason = "No compatible provider is available; send to the review inbox instead of silently consuming Manus tasks.";
  }

  const capabilities = route === "manus"
    ? [...MANUS_CAPABILITIES]
    : route === "github"
      ? ["github.review", "github.issue", "human.approval"]
      : ["text.generate", "document.analyze"];

  const steps = route === "github"
    ? ["prepare_review_packet", "await_chatgpt_review", "require_explicit_approval", "dispatch_approved_work"]
    : route === "manus"
      ? ["dispatch_to_agent", "track_task", "validate_result", "deliver_artifacts"]
      : ["generate_response", "check_non_empty_result", "deliver_response"];

  return Object.freeze({
    version: 2,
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

function normalizeProjectText(value) {
  return String(value || "").toLocaleLowerCase("fa")
    .replace(/[\u064a]/g, "ی").replace(/[\u0643]/g, "ک")
    .replace(/[\u200c\s]+/g, " ").replace(/[،؛:,.!?؟]/g, " ").trim();
}

/**
 * Continue a project only when the message clearly refers to it. An empty
 * project explicitly opened in the UI can receive its first request; otherwise
 * a standalone new request creates a new project, never the active Task.
 */
export function resolveProjectForRequest({ text, projects = [], activeProject = null } = {}) {
  const normalized = normalizeProjectText(text);
  const candidates = Array.isArray(projects) ? projects : [];
  const named = candidates
    .filter(project => project?.id && project?.name && normalizeProjectText(project.name).length >= 3)
    .filter(project => normalized.includes(normalizeProjectText(project.name)))
    .sort((a, b) => normalizeProjectText(b.name).length - normalizeProjectText(a.name).length)[0];
  if (named) return { project: named, mode: named.taskId ? "continue" : "start", reason: "project_name_match" };

  if (activeProject && !activeProject.taskId && activeProject.state === "new") {
    return { project: activeProject, mode: "start", reason: "explicitly_opened_empty_project" };
  }
  if (activeProject && activeProject.continuationArmed === true && (activeProject.taskId || activeProject.provider || activeProject.githubIssueNumber)) {
    return { project: activeProject, mode: "continue", reason: "continue_button_selected" };
  }
  if (activeProject && (activeProject.taskId || activeProject.provider) && PATTERNS.continuation.test(normalized)) {
    return { project: activeProject, mode: "continue", reason: "explicit_continuation_reference" };
  }
  return { project: null, mode: "new", reason: "independent_request" };
}

const BRIDGE_PREFIX = /^(?:\[github(?:-bridge)?\]|#github-bridge|github\s*bridge\s*:|پل\s*گیت[\s\u200c]*هاب\s*:|پل\s*گیتهاب\s*:|از\s*طریق\s*پل\s*گیت[\s\u200c]*هاب\s*:)[ \t]*/i;

const PROJECT_ACTION = /(?:\b(?:build|create|make|develop|implement|code|program|compile|package|generate)\b|\b(?:fix|modify|update|refactor)\s+(?:the\s+)?(?:code|app|site|project|repo|repository)\b|بساز|بسازش|بسازید|ایجاد\s*کن|درست\s*کن|طراحی\s*و\s*پیاده|پیاده\s*سازی|پیاده\s*کن|کدنویسی|برنامه\s*نویسی|توسعه\s*بده|توسعه\s*ده|اصلاح\s*کن|تغییر\s*بده|تبدیل\s*کن|خروجی\s*بگیر)/i;
const PROJECT_NOUN = /(?:\b(?:app|application|android|apk|website|web\s*site|software|project|repository|repo|zip|source\s*code|file|script|bot|api)\b|اپ(?:لیکیشن)?|برنامه(?:\s*اندروید)?|نرم\s*افزار|وب\s*سایت|سایت|پروژه|مخزن|فایل|زیپ|کد|ربات|اسکریپت)/i;
const EXPLANATION_INTENT = /(?:\b(?:explain|what\s+is|why|how\s+does|translate|summari[sz]e|compare|define)\b|توضیح\s*بده|چیست|چیه|چرا|چطور|چگونه|ترجمه\s*کن|خلاصه\s*کن|مقایسه\s*کن)/i;

export function parseBridgePrefix(input) {
  const text = String(input || "").trim();
  const match = text.match(BRIDGE_PREFIX);
  return match ? { explicit: true, text: text.slice(match[0].length).trim() } : { explicit: false, text };
}

export function classifyRequest(input) {
  const parsed = parseBridgePrefix(input);
  const text = parsed.text;
  if (parsed.explicit) return { route: "github", reason: "explicit_bridge", text };
  const hasProjectAction = PROJECT_ACTION.test(text);
  const hasProjectNoun = PROJECT_NOUN.test(text);
  if (hasProjectAction && (hasProjectNoun || text.length > 30)) {
    return { route: "github", reason: "project_work", text };
  }
  if (PROJECT_ACTION.test(text) && !EXPLANATION_INTENT.test(text)) {
    return { route: "github", reason: "build_action", text };
  }
  return { route: "model", reason: "general_request", text };
}


export function resolveRoute(explicitBridge, selectedProvider = "auto") {
  if (explicitBridge) return "github";
  if (selectedProvider === "gemini" || selectedProvider === "openrouter") return selectedProvider;
  return "manus";
}

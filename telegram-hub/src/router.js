const BRIDGE_PREFIX = /^(?:\[github(?:-bridge)?\]|#github-bridge|github\s*bridge\s*:|پل\s*گیت[\s\u200c]*هاب\s*:|پل\s*گیتهاب\s*:|از\s*طریق\s*پل\s*گیت[\s\u200c]*هاب\s*:)[ \t]*/i;

export function parseBridgePrefix(input) {
  const text = String(input || "").trim();
  const match = text.match(BRIDGE_PREFIX);
  return match ? { explicit: true, text: text.slice(match[0].length).trim() } : { explicit: false, text };
}

const PROVIDER_PREFIX = /^(?:(?:gemini|جمینی|جیمینی|گوگل\s*جمینی)|(?:openrouter|open\s*router|اوپن\s*روتر|ان\s*روتر)|(?:groq|گروک)|(?:manus|مانوس)|(?:deepseek|deep\s*seek|دیپ[\s\u200c]*سیک)|(?:grok|گروک)|(?:chatgpt|chat\s*gpt|چت[\s\u200c]*جی[\s\u200c]*پی[\s\u200c]*تی)|(?:claude|کلود|کلاد))(?:[ \t]*[,،:：-]?[ \t]+|[ \t]*[:：][ \t]*)/i;

export function parseProviderPrefix(input) {
  const text = String(input || "").trim();
  const match = text.match(PROVIDER_PREFIX);
  if (!match) return { provider: null, text };
  const token = match[0].trim().replace(/[,،:：-]+$/, "").trim().toLowerCase();
  const provider = /^(?:gemini|جمینی|جیمینی|گوگل\s*جمینی)$/i.test(token) ? "gemini"
    : /^(?:openrouter|open\s*router|اوپن\s*روتر|ان\s*روتر)$/i.test(token) ? "openrouter"
    : /^(?:groq|گروک)$/i.test(token) ? "groq"
    : /^(?:manus|مانوس)$/i.test(token) ? "manus"
    : /^(?:deepseek|deep\s*seek|دیپ[\s\u200c]*سیک)$/i.test(token) ? "deepseek"
    : /^(?:grok|گروک)$/i.test(token) ? "grok"
    : /^(?:chatgpt|chat\s*gpt|چت[\s\u200c]*جی[\s\u200c]*پی[\s\u200c]*تی)$/i.test(token) ? "chatgpt"
    : "claude";
  return { provider, text: text.slice(match[0].length).trim() };
}

export function resolveRoute(explicitBridge, selectedProvider = "auto") {
  if (explicitBridge) return "github";
  if (selectedProvider === "gemini" || selectedProvider === "groq" || selectedProvider === "openrouter") return selectedProvider;
  return "manus";
}


export function parseUseCommand(input) {
  const text = String(input || "").replace(/[\\u200B-\\u200D\\uFEFF]/g, "").replace(/\\u00A0/g, " ").trim();
  const match = text.match(/^\\/use(?:@[^\\s]+)?(?:\\s+([^\\s]+))?(?:\\s+([\\s\\S]*))?$/i);
  if (!match) return null;
  return { provider: String(match[1] || "").toLowerCase(), text: String(match[2] || "").trim() };
}

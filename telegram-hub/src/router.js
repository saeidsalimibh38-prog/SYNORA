const BRIDGE_PREFIX = /^(?:\[github(?:-bridge)?\]|#github-bridge|github\s*bridge\s*:|پل\s*گیت[\s\u200c]*هاب\s*:|پل\s*گیتهاب\s*:|از\s*طریق\s*پل\s*گیت[\s\u200c]*هاب\s*:)[ \t]*/i;

export function parseBridgePrefix(input) {
  const text = String(input || "").trim();
  const match = text.match(BRIDGE_PREFIX);
  return match ? { explicit: true, text: text.slice(match[0].length).trim() } : { explicit: false, text };
}

export function resolveRoute(explicitBridge, selectedProvider = "auto") {
  if (explicitBridge) return "github";
  if (selectedProvider === "gemini" || selectedProvider === "openrouter") return selectedProvider;
  return "manus";
}

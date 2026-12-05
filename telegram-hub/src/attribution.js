const PROVIDER_LABELS = Object.freeze({
  manus: "Manus",
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  "github-bridge": "پل GitHub"
});

export function formatProviderAttribution(provider, model = null) {
  const id = String(provider || "unknown").trim().toLowerCase();
  const label = PROVIDER_LABELS[id] || (id === "unknown" ? "نامشخص" : id);
  if (id === "manus") return "پاسخ‌دهنده: Manus · مدل زیربنایی از API اعلام نشده";
  if (id === "github-bridge") return "مسیر اجرا: پل GitHub · پاسخ نهایی هنوز تولید نشده";
  return "پاسخ‌دهنده: " + label + (model ? " · مدل: " + String(model).slice(0, 160) : "");
}

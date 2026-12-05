const PROVIDER_SIGNATURES = Object.freeze({
  manus: Object.freeze({ label: "Manus", mark: "🟠", signature: "MANUS · SYNORA" }),
  gemini: Object.freeze({ label: "Google Gemini", mark: "🔵", signature: "GEMINI · SYNORA" }),
  openrouter: Object.freeze({ label: "OpenRouter", mark: "🟣", signature: "OPENROUTER · SYNORA" }),
  "github-bridge": Object.freeze({ label: "پل GitHub", mark: "🐙", signature: "GITHUB BRIDGE · SYNORA" })
});

export function formatProviderAttribution(provider, model = null) {
  const id = String(provider || "unknown").trim().toLowerCase();
  const entry = PROVIDER_SIGNATURES[id] || {
    label: id === "unknown" ? "نامشخص" : id,
    mark: "⚪",
    signature: "UNKNOWN · SYNORA"
  };
  const lines = [
    "━━ امضای پاسخ ━━",
    entry.mark + " پاسخ‌دهنده: " + entry.label
  ];
  if (id === "manus") {
    lines.push("🧩 نوع عامل: اجرای وظیفه و ساخت خروجی");
    lines.push("🔖 مدل زیربنایی: از API اعلام نشده");
    lines.push("✍️ امضای عامل: " + entry.signature);
  } else if (id === "github-bridge") {
    lines.push("🔖 وضعیت: مسیر بررسی و ارجاع؛ نه تولید پاسخ مدل");
    lines.push("✍️ امضا: " + entry.signature);
  } else {
    if (model) lines.push("🔖 مدل واقعی: " + String(model).replace(/[\\r\\n]+/g, " ").slice(0, 160));
    lines.push("✍️ امضای مدل: " + entry.signature);
  }
  return lines.join("\n");
}

import test from "node:test";
import assert from "node:assert/strict";
import { formatProviderAttribution } from "../src/attribution.js";

test("text provider attribution includes the actual model identifier", () => {
  assert.equal(
    formatProviderAttribution("gemini", "gemini-3.5-flash-lite"),
    "پاسخ‌دهنده: Google Gemini · مدل: gemini-3.5-flash-lite"
  );
  assert.equal(
    formatProviderAttribution("openrouter", "meta-llama/llama-3.3-70b-instruct:free"),
    "پاسخ‌دهنده: OpenRouter · مدل: meta-llama/llama-3.3-70b-instruct:free"
  );
});

test("Manus attribution does not claim an unknown underlying model", () => {
  assert.equal(
    formatProviderAttribution("manus"),
    "پاسخ‌دهنده: Manus · مدل زیربنایی از API اعلام نشده"
  );
});

test("unknown provider is clearly marked", () => {
  assert.equal(formatProviderAttribution(""), "پاسخ‌دهنده: نامشخص");
});

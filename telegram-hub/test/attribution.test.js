import test from "node:test";
import assert from "node:assert/strict";
import { formatProviderAttribution } from "../src/attribution.js";

test("Gemini signature displays provider, exact model, and stable identity", () => {
  const signature = formatProviderAttribution("gemini", "gemini-3.5-flash-lite");
  assert.match(signature, /Google Gemini/);
  assert.match(signature, /gemini-3.5-flash-lite/);
  assert.match(signature, /GEMINI · SYNORA/);
});

test("OpenRouter signature displays provider, actual returned model, and stable identity", () => {
  const signature = formatProviderAttribution("openrouter", "meta-llama/llama-3.3-70b-instruct:free");
  assert.match(signature, /OpenRouter/);
  assert.match(signature, /meta-llama\/llama-3\.3-70b-instruct:free/);
  assert.match(signature, /OPENROUTER · SYNORA/);
});

test("Manus is signed as an agent without inventing its underlying model", () => {
  const signature = formatProviderAttribution("manus");
  assert.match(signature, /Manus/);
  assert.match(signature, /مدل زیربنایی: از API اعلام نشده/);
  assert.match(signature, /MANUS · SYNORA/);
});

test("GitHub bridge is identified as a route, not a model", () => {
  const signature = formatProviderAttribution("github-bridge");
  assert.match(signature, /مسیر بررسی و ارجاع/);
  assert.match(signature, /GITHUB BRIDGE · SYNORA/);
});

test("unknown provider is clearly marked", () => {
  assert.match(formatProviderAttribution(""), /نامشخص/);
});

test("model identifier is preserved exactly and newline injection is flattened", () => {
  const signature = formatProviderAttribution("gemini", "gemini-3.5-flash-lite\\nFAKE SIGNATURE");
  assert.match(signature, /gemini-3.5-flash-lite FAKE SIGNATURE/);
  assert.doesNotMatch(signature, /lite\\nFAKE/);
});

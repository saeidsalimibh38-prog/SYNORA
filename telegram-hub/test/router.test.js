import test from "node:test";
import assert from "node:assert/strict";
import { parseBridgePrefix, parseProviderPrefix, parseUseCommand, resolveRoute } from "../src/router.js";

test("GitHub bridge prefixes are recognized and removed", () => {
  for (const prompt of [
    "پل گیت‌هاب: یه فایل تست بساز",
    "پل گیتهاب: ساخت یک پروژه",
    "GitHub Bridge: create a README",
    "[github] prepare the release package",
    "#github-bridge create the app"
  ]) {
    const result = parseBridgePrefix(prompt);
    assert.equal(result.explicit, true, prompt);
    assert.ok(result.text.length > 0);
    assert.ok(!result.text.toLowerCase().startsWith("github bridge"));
    assert.ok(!result.text.startsWith("پل گیت"));
  }
});

test("ordinary mentions of GitHub do not force the bridge", () => {
  const result = parseBridgePrefix("GitHub چیست؟");
  assert.equal(result.explicit, false);
  assert.equal(result.text, "GitHub چیست؟");
});


test("leading Persian and English provider names select an explicit route and are removed", () => {
  const cases = [
    ["جمینی لطفاً این متن را خلاصه کن", "gemini", "لطفاً این متن را خلاصه کن"],
    ["جیمینی: این سؤال را جواب بده", "gemini", "این سؤال را جواب بده"],
    ["Gemini, explain this", "gemini", "explain this"],
    ["ان روتر این متن را بررسی کن", "openrouter", "این متن را بررسی کن"],
    ["اوپن روتر: compare these options", "openrouter", "compare these options"],
    ["OpenRouter, summarize this", "openrouter", "summarize this"],
    ["گروک این متن را توضیح بده", "groq", "این متن را توضیح بده"],
    ["Groq: explain this", "groq", "explain this"],
    ["مانوس این اپ را بساز", "manus", "این اپ را بساز"],
    ["Manus: create a project", "manus", "create a project"],
    ["دیپ سیک این را تحلیل کن", "deepseek", "این را تحلیل کن"],
    ["Grok: explain the result", "grok", "explain the result"],
    ["چت جی پی تی این متن را بازنویسی کن", "chatgpt", "این متن را بازنویسی کن"],
    ["Claude: review this", "claude", "review this"]
  ];
  for (const [input, provider, text] of cases) {
    const result = parseProviderPrefix(input);
    assert.equal(result.provider, provider, input);
    assert.equal(result.text, text, input);
  }
});

test("provider names later in a sentence do not change routing", () => {
  for (const input of ["لطفاً درباره جمینی توضیح بده", "من OpenRouter را می‌شناسم", "این کار را با مانوس مقایسه کن"]) {
    const result = parseProviderPrefix(input);
    assert.equal(result.provider, null, input);
    assert.equal(result.text, input);
  }
});

test("Manus is the default direct agent for every ordinary request", () => {
  assert.equal(resolveRoute(false, "auto"), "manus");
  assert.equal(resolveRoute(false, "manus"), "manus");
  assert.equal(resolveRoute(false, undefined), "manus");
});

test("Gemini and OpenRouter can still be selected manually", () => {
  assert.equal(resolveRoute(false, "gemini"), "gemini");
  assert.equal(resolveRoute(false, "openrouter"), "openrouter");
});

test("explicit GitHub bridge marker overrides the selected provider", () => {
  assert.equal(resolveRoute(true, "auto"), "github");
  assert.equal(resolveRoute(true, "manus"), "github");
  assert.equal(resolveRoute(true, "gemini"), "github");
  assert.equal(resolveRoute(true, "openrouter"), "github");
});


test("combined /use provider command preserves the following request body", () => {
  const result = parseUseCommand("/use groq\\n\\nExplain generative AI and agentic AI.");
  assert.deepEqual(result, { provider: "groq", text: "Explain generative AI and agentic AI." });
});

test("standalone /use commands remain selectable without a request body", () => {
  assert.deepEqual(parseUseCommand("/use groq"), { provider: "groq", text: "" });
  assert.deepEqual(parseUseCommand("/use"), { provider: "", text: "" });
});

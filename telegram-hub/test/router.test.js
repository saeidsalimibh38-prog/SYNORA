import test from "node:test";
import assert from "node:assert/strict";
import { parseBridgePrefix, resolveRoute } from "../src/router.js";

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

import test from "node:test";
import assert from "node:assert/strict";
import { classifyRequest, parseBridgePrefix, resolveRoute } from "../src/router.js";

test("natural-language project and build requests use the GitHub bridge", () => {
  for (const prompt of [
    "یه اپ اندروید برام بساز",
    "لطفاً این سایت رو اصلاح کن",
    "Build an Android APK for this project",
    "Create a ZIP file with the source code",
    "این پروژه رو با قابلیت ورود توسعه بده"
  ]) {
    assert.equal(classifyRequest(prompt).route, "github", prompt);
  }
});

test("general questions and explanation requests use a text model", () => {
  for (const prompt of [
    "هوش مصنوعی چطور کار می‌کنه؟",
    "این متن رو خلاصه کن",
    "Translate this paragraph into Persian",
    "Explain what an API is"
  ]) {
    assert.equal(classifyRequest(prompt).route, "model", prompt);
  }
});

test("explicit GitHub bridge prefix forces bridge routing and is removed from task text", () => {
  for (const prompt of [
    "پل گیت‌هاب: یه فایل تست بساز",
    "پل گیتهاب: ساخت یک پروژه",
    "GitHub Bridge: create a README",
    "[github] prepare the release package",
    "#github-bridge create the app"
  ]) {
    const result = classifyRequest(prompt);
    assert.equal(result.route, "github", prompt);
    assert.equal(result.reason, "explicit_bridge");
    assert.ok(!result.text.toLowerCase().startsWith("github bridge"));
    assert.ok(!result.text.startsWith("پل گیت"));
  }
});

test("ordinary mentions of GitHub do not force the bridge", () => {
  assert.equal(classifyRequest("GitHub چیست؟").route, "model");
});


test("Manus is the default direct agent; GitHub bridge is explicit only", () => {
  assert.equal(resolveRoute(false, "auto"), "manus");
  assert.equal(resolveRoute(false, "manus"), "manus");
  assert.equal(resolveRoute(false, "gemini"), "gemini");
  assert.equal(resolveRoute(false, "openrouter"), "openrouter");
  assert.equal(resolveRoute(true, "auto"), "github");
  assert.equal(resolveRoute(true, "gemini"), "github");
});

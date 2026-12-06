import test from "node:test";
import assert from "node:assert/strict";
import { generateText, listProviders } from "../src/providers.js";

test("provider catalog separates active adapters from planned integrations", () => {
  const items = listProviders({ MANUS_API_KEY: "m", GEMINI_API_KEY: "g" });
  assert.equal(items.find(item => item.id === "manus").available, true);
  assert.equal(items.find(item => item.id === "gemini").available, true);
  assert.equal(items.find(item => item.id === "openrouter").available, false);
  assert.equal(listProviders({ OPENROUTER_API_KEY: "key" }).find(item => item.id === "openrouter").available, true, "OpenRouter is ready with the free-model default");
  assert.equal(listProviders({ OPENROUTER_API_KEY: "key", OPENROUTER_MODEL: "openrouter/free" }).find(item => item.id === "openrouter").available, true);
  assert.equal(items.find(item => item.id === "deepseek").mode, "planned");
  assert.equal(items.find(item => item.id === "chatgpt").available, false);
});

test("Gemini adapter uses server-side key and normalizes generated text", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: "Gemini response" }] } }]
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await generateText({ GEMINI_API_KEY: "test-key" }, "gemini", "Hello");
    assert.equal(result.text, "Gemini response");
    assert.match(captured.url, /models%2F|models\/gemini-3\.5-flash-lite/);
    assert.equal(result.model, "gemini-3.5-flash-lite");
    assert.equal(captured.options.headers["x-goog-api-key"], "test-key");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenRouter adapter uses configured model and normalizes chat completion", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      model: "vendor/model-free",
      choices: [{ message: { content: "OpenRouter response" } }]
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await generateText({
      OPENROUTER_API_KEY: "test-key",
      OPENROUTER_MODEL: "vendor/model-free"
    }, "openrouter", "Hello");
    assert.equal(result.text, "OpenRouter response");
    assert.equal(result.model, "vendor/model-free");
    assert.equal(captured.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(captured.options.headers.authorization, "Bearer test-key");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OpenRouter defaults to the explicitly free model when no model variable is set", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      model: "vendor/free-model",
      choices: [{ message: { content: "Free route response" } }]
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await generateText({ OPENROUTER_API_KEY: "test-key" }, "openrouter", "Hello");
    assert.equal(result.text, "Free route response");
    assert.equal(captured.options.headers.authorization, "Bearer test-key");
    assert.ok(captured.options.body.includes('"model":"openrouter/free"'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Groq adapter uses the OpenAI-compatible endpoint and configured default model", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options };
    return new Response(JSON.stringify({
      model: "openai/gpt-oss-120b",
      choices: [{ message: { content: "Groq independent review" } }]
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await generateText({ GROQ_API_KEY: "test-groq-key" }, "groq", "Review this answer");
    assert.equal(result.text, "Groq independent review");
    assert.equal(result.provider, "groq");
    assert.equal(result.model, "openai/gpt-oss-120b");
    assert.equal(captured.url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(captured.options.headers.authorization, "Bearer test-groq-key");
    assert.ok(captured.options.body.includes('"model":"openai/gpt-oss-120b"'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("text adapters reject missing credentials without making a network call", async () => {
  await assert.rejects(() => generateText({}, "gemini", "Hello"), error => error.code === "GEMINI_NOT_CONFIGURED");
  await assert.rejects(() => generateText({}, "openrouter", "Hello"), error => error.code === "OPENROUTER_NOT_CONFIGURED");
  await assert.rejects(() => generateText({}, "groq", "Hello"), error => error.code === "GROQ_NOT_CONFIGURED");
});


test("Gemini HTTP failures expose status category without leaking response details", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    error: { message: "private provider diagnostic" }
  }), { status: 403, headers: { "content-type": "application/json" } });
  try {
    await assert.rejects(
      () => generateText({ GEMINI_API_KEY: "secret-test-key" }, "gemini", "Hello"),
      error => error.code === "GEMINI_AUTH_ERROR_403" && error.status === 403 && !error.message.includes("private")
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

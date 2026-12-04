import test from "node:test";
import assert from "node:assert/strict";
import { classifyTelegramRequest } from "../src/worker.js";

test("routes short text requests to Gemini without explicit provider selection", () => {
  assert.equal(classifyTelegramRequest("این متن را به انگلیسی ترجمه کن").provider_id, "gemini");
  assert.equal(classifyTelegramRequest("تورم چیست؟").provider_id, "gemini");
});

test("routes project, code, file and build work to Manus", () => {
  for (const prompt of ["یک اپ اندرویدی بساز", "این مخزن GitHub را اصلاح کن", "برایم فایل ZIP بساز", "کد این پروژه را دیباگ کن", "یک وب‌سایت ایجاد کن"]) {
    assert.equal(classifyTelegramRequest(prompt).provider_id, "manus", prompt);
  }
});

test("routes long and explicitly multi-step requests to Manus", () => {
  assert.equal(classifyTelegramRequest("مرحله به مرحله توضیح بده").provider_id, "manus");
  assert.equal(classifyTelegramRequest("الف".repeat(1801)).provider_id, "manus");
});

test("explicit provider choice always overrides automatic routing", () => {
  assert.equal(classifyTelegramRequest("یک اپ بساز", "gemini").provider_id, "gemini");
  assert.equal(classifyTelegramRequest("این را ترجمه کن", "manus").provider_id, "manus");
  assert.equal(classifyTelegramRequest("یک سؤال کوتاه", "openrouter").provider_id, "openrouter");
});

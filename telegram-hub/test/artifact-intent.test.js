import test from "node:test";
import assert from "node:assert/strict";
import { requestExpectsArtifact } from "../src/artifact-intent.js";

test("plain conversation and questions do not expect an artifact", () => {
  for (const text of [
    "مانوس یه سوال بپرس",
    "اگر میشد میرفتم ته دنیا شاید جایی برای آرامش پیدا شه",
    "ادامه گفت‌وگو را به صورت متن بفرست",
    "چی چی لازم نبود، مانوس رو بفرست"
  ]) assert.equal(requestExpectsArtifact(text), false, text);
});

test("negated attachment mentions do not create a false artifact requirement", () => {
  for (const text of [
    "فایل پیوست نداره، ادامه گفت‌وگو که داره متن گفت‌وگو بفرست",
    "برای این درخواست فایل لازم نیست",
    "فایل نمی‌خوام، فقط متن پاسخ را بفرست",
    "بدون فایل جواب بده"
  ]) assert.equal(requestExpectsArtifact(text), false, text);
});

test("explicit artifact creation and delivery requests expect an artifact", () => {
  for (const text of [
    "یک فایل ZIP بساز",
    "فایل اصلاح‌شده را بفرست",
    "برایم یک اپلیکیشن اندروید بساز",
    "تصویر را تولید کن",
    "Create a PDF report",
    "Build a website"
  ]) assert.equal(requestExpectsArtifact(text), true, text);
});

test("mentioning an input file for review does not expect a new output file", () => {
  assert.equal(requestExpectsArtifact("این فایل را بررسی و خلاصه کن"), false);
});

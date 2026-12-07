const ARTIFACT_TERMS = String.raw`(?:فایل(?:‌|\s*)?(?:ها)?|پیوست|ضمیمه|خروجی|دانلود|apk|mp4|zip|pdf|png|jpe?g|تصویر|عکس|ویدئو|ویدیو|اپ(?:لیکیشن)?|برنامه|سایت|وب.?سایت|ربات|پروژه|اسکریپت|کد منبع|source code|file|attachment|artifact|download|app|website|bot|project|script)`;

const NEGATED_ARTIFACT = new RegExp(
  String.raw`(?:بدون|بی\s*(?:نیاز\s*)?از)\s*(?:هیچ\s*)?${ARTIFACT_TERMS}|(?:${ARTIFACT_TERMS})(?:\s+\S{1,18}){0,2}\s*(?:لازم\s+نیست|ضروری\s+نیست|نیاز\s+نیست|نداره|ندارد|نمی\s*خوام|نمی\s*خواهم|نمی\s*خواد|نفرست|ارسال\s+نکن|پیوست\s+نکن)|(?:فقط|صرفاً)\s*(?:متن|گفت.?وگو|پاسخ)`,
  "i"
);

const ARTIFACT_ACTION = String.raw`(?:بساز|ایجاد\s+کن|تولید\s+کن|درست\s+کن|آماده\s+کن|تهیه\s+کن|اصلاح\s+کن|ویرایش\s+کن|تکمیل\s+کن|بسته.?بندی\s+کن|خروجی\s+بگیر|دانلود\s+بده|بفرست|ارسال\s+کن|پیوست\s+کن|ضمیمه\s+کن|بسازید|create|generate|build|make|prepare|export|attach|send|upload|edit|modify|fix)`;

export function requestExpectsArtifact(value) {
  const text = String(value || "").normalize("NFKC")
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک").trim();
  if (!text || NEGATED_ARTIFACT.test(text)) return false;

  const actionBeforeTerm = new RegExp(ARTIFACT_ACTION + String.raw`(?:\s+\S{1,18}){0,3}\s+${ARTIFACT_TERMS}`, "i");
  const termBeforeAction = new RegExp(ARTIFACT_TERMS + String.raw`(?:\s+\S{1,18}){0,4}\s+${ARTIFACT_ACTION}`, "i");
  return actionBeforeTerm.test(text) || termBeforeAction.test(text);
}

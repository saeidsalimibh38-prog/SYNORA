const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

export function extractLedgerJobId(text = "") {
  return String(text || "").match(UUID)?.[0] || null;
}

export function isLedgerLookupRequest(text = "") {
  const value = String(text || "").trim();
  if (!value || value.startsWith("/ledger") || value.startsWith("/status")) return false;
  const action = /(گزارش|وضعیت|پیگیری|نتیجه|وضعیت‌یابی|status|ledger)/i.test(value);
  const subject = /(تسک|task|درخواست|اجرا|آزمایش|کار قبلی)/i.test(value);
  const reference = /(آخرین|قبلی|همین|مربوط|شناسه|شماره|آزمایش|recent|latest|previous)/i.test(value);
  return action && subject && (reference || /گزارش وضعیت/i.test(value));
}

export function selectLedgerJob(jobs = [], text = "") {
  const values = Array.isArray(jobs) ? jobs.filter(job => job && typeof job.id === "string") : [];
  if (!values.length) return null;
  const query = String(text || "").toLowerCase();
  const correctionQuery = /(self.?correction|اصلاح خودکار|اصلاح)/i.test(query);
  const candidates = correctionQuery
    ? values.filter(job => /(self.?correction|اصلاح خودکار|اصلاح)/i.test(String(job.text || "")))
    : values;
  // A topic-specific lookup must never silently fall back to an unrelated,
  // newer job. Returning null lets the caller report "not found" accurately.
  if (!candidates.length) return null;
  return candidates.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0] || null;
}

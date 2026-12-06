const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

export function extractLedgerJobId(text = "") {
  // Only accept an explicit command argument. A UUID quoted in a copied
  // report is context, not a request to reopen that historical job.
  return String(text || "").match(/^\s*\/ledger(?:@\w+)?\s+([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\s*$/i)?.[1] || null;
}

export function extractLedgerFilename(text = "") {
  return String(text || "").match(/[a-z0-9][a-z0-9_-]*\.zip\b/i)?.[0] || "";
}

export function isLedgerLookupRequest(text = "") {
  const value = String(text || "").trim();
  if (!value || value.startsWith("/ledger") || value.startsWith("/status")) return false;
  const action = /(گزارش|وضعیت|پیگیری|نتیجه|وضعیت‌یابی|status|ledger)/i.test(value);
  const subject = /(تسک|task|درخواست|اجرا|آزمایش|کار قبلی)/i.test(value);
  const reference = /(آخرین|قبلی|همین|مربوط|شناسه|شماره|آزمایش|recent|latest|previous)/i.test(value);
  return action && subject && (reference || /گزارش وضعیت/i.test(value));
}


export function selectLedgerJob(jobs = [], text = "", { filenameAlreadyFiltered = false } = {}) {
  const values = Array.isArray(jobs) ? jobs.filter(job => job && typeof job.id === "string") : [];
  if (!values.length) return null;
  const query = String(text || "").toLowerCase();
  // If the user names an exact artifact, require that exact artifact in the
  // original request. A broad "correction" keyword is not sufficient.
  const filename = query.match(/[a-z0-9][a-z0-9_-]*\.zip\b/i)?.[0];
  let candidates = values;
  if (filename) {
    // The state endpoint may already have matched this exact filename against
    // the original request OR a durable delivery receipt. Otherwise, retain
    // the local exact-text guard for callers with an unfiltered job list.
    candidates = filenameAlreadyFiltered
      ? values
      : values.filter(job => String(job.text || "").toLowerCase().includes(filename));
  } else if (/(self.?correction|اصلاح خودکار|اصلاح)/i.test(query)) {
    candidates = values.filter(job => /(self.?correction|اصلاح خودکار|اصلاح)/i.test(String(job.text || "")));
  }
  if (!candidates.length) return null;
  return candidates.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0] || null;
}

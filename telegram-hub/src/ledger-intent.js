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
  const value = String(text || "").replace(/[\u200c\s]+/g, " ").trim();
  if (!value || /^\/(?:ledger|status)(?:@\w+)?(?:\s|$)/i.test(value)) return false;

  // A Ledger lookup must read like a request to retrieve an existing job's
  // status/report. Merely mentioning "report", "task", "request", or "test"
  // inside a new work request must never divert it away from normal dispatch.
  const asksForExistingJob = /(?:آخرین|قبلی|همین|مربوط به|با شناسه|شماره(?:‌|\s*)پیگیری|recent|latest|previous)/i.test(value);
  const lookupLead = /^(?:(?:لطفاً|لطفا|خواهشاً|خواهشا)\s*)?(?:(?:گزارش|وضعیت|پیگیری|نتیجه)\s+(?:آخرین|قبلی|همین|مربوط|task|تسک)|(?:آخرین|قبلی)\s+(?:وضعیت|گزارش)\s+(?:درخواست|task|تسک)|(?:وضعیت|گزارش)\s+(?:درخواست|task|تسک)\s+(?:با\s+)?(?:شناسه|شماره))/i.test(value);
  const explicitStatusQuestion = /^(?:(?:لطفاً|لطفا)\s*)?(?:وضعیت|گزارش وضعیت|پیگیری وضعیت)\s+(?:درخواست|task|تسک)\b/i.test(value)
    && asksForExistingJob;
  const reportRetrieval = /گزارش\s+یکپارچه/i.test(value)
    && /(?:نمایش\s+بده|نشان\s+بده|پیدا\s+کن|بازیابی\s+کن|retrieve|show|find)/i.test(value);
  const imperativeNewWork = /(?:بساز|ایجاد\s+کن|تولید\s+کن|آماده\s+کن|اجرا\s+کن|انجام\s+بده|شروع\s+کن|بنویس|طراحی\s+کن|create|build|make|generate|run|start|prepare)/i.test(value);

  return !imperativeNewWork && (lookupLead || explicitStatusQuestion || reportRetrieval);
}


export function selectLedgerJob(jobs = [], text = "", { filenameAlreadyFiltered = false } = {}) {
  // A report-lookup job is not evidence for the artifact it mentions.
  // Exclude it before topic/filename selection so a lookup cannot select itself.
  const values = Array.isArray(jobs)
    ? jobs.filter(job => job && typeof job.id === "string" && !isLedgerLookupRequest(job.text))
    : [];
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

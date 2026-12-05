function normalizeDiagnosticRequest(value) {
  return String(value || "").normalize("NFKC").replace(/^@\w+\s+/, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function eventTime(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Manus returns a task-wide event stream. Scope it to the selected SYNORA job:
 * prefer the matching user_message boundary in newest-first history; use the
 * job creation time only when the exact request text is absent.
 */
export function scopeDiagnosticsToJob(messages, webhookEvents, job) {
  const allMessages = Array.isArray(messages) ? messages : [];
  const allWebhooks = Array.isArray(webhookEvents) ? webhookEvents : [];
  const wanted = normalizeDiagnosticRequest(job?.text);
  let boundary = -1;
  if (wanted) {
    boundary = allMessages.findIndex(item => {
      if (item?.type !== "user_message") return false;
      const body = item?.user_message?.content ?? item?.user_message ?? item?.content ?? item?.message?.content;
      const actual = normalizeDiagnosticRequest(typeof body === "string" ? body : body?.text || body?.content);
      return actual === wanted || (actual.length > wanted.length && actual.startsWith(wanted));
    });
  }

  let scopedMessages;
  let matchedBy;
  if (boundary >= 0) {
    // API order is newest first; everything through the matching request
    // belongs to this request, older entries belong to prior task activity.
    scopedMessages = allMessages.slice(0, boundary + 1);
    matchedBy = "شناسه متن درخواست";
  } else {
    const createdAt = eventTime(job?.createdAt);
    scopedMessages = createdAt
      ? allMessages.filter(item => eventTime(item?.timestamp || item?.created_at || item?.createdAt) >= createdAt)
      : [];
    matchedBy = createdAt ? "زمان ثبت درخواست" : "بدون تطبیق قابل اعتماد";
  }

  const createdAt = eventTime(job?.createdAt);
  const scopedWebhooks = createdAt
    ? allWebhooks.filter(item => eventTime(item?.timestamp || item?.created_at || item?.createdAt) >= createdAt)
    : [];
  return { messages: scopedMessages, webhookEvents: scopedWebhooks, matchedBy };
}

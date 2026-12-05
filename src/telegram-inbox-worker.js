const REPO = "saeidsalimibh38-prog/SYNORA";
const OWNER = "saeidsalimibh38-prog";
const PAIRED_CHAT_ID = "-5338351363";
const PROJECT_MARKER = "<!-- SYNORA_PROJECT_THREAD:v1 -->";
const PROJECT_REF_PREFIX = "<!-- SYNORA_PROJECT_ISSUE:";
const CHAT_MARKER_PREFIX = "<!-- SYNORA_TELEGRAM_CHAT_ID:";
const PAIR_KEY = "telegram-inbox:paired-chat:v1";
const UPDATE_PREFIX = "telegram-inbox:update:";
const PENDING_PREFIX = "telegram-inbox:pending:";
const REQUEST_PREFIX = "telegram-project:request:v1:";
const PAGE_SIZE = 8;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function equalSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function projectMarker(number) { return PROJECT_REF_PREFIX + String(number) + " -->"; }
function telegramChatMarker(chatId) { return CHAT_MARKER_PREFIX + String(chatId) + " -->"; }
function isProjectIssue(issue) {
  return issue && !issue.pull_request && typeof issue.body === "string" && issue.body.includes(PROJECT_MARKER) && issue.user?.login === OWNER;
}
function projectName(issue) {
  return String(issue?.title || "پروژه").replace(/^\[SYNORA-PROJECT\]\s*/i, "").trim() || "پروژه";
}
function projectStatus(issue) { return issue?.state === "closed" ? "بسته/آرشیو شده" : "فعال"; }
function pageCount(total) { return Math.max(1, Math.ceil(total / PAGE_SIZE)); }
async function telegram(env, method, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) throw new Error("Telegram API request failed.");
  return data.result;
}
async function send(env, chatId, text, replyMarkup = null) {
  return telegram(env, "sendMessage", { chat_id: chatId, text: String(text).slice(0, 3900), ...(replyMarkup ? { reply_markup: replyMarkup } : { reply_markup: { keyboard: [[{ text: "پروژه‌های گیت‌هاب" }, { text: "درخواست جدید" }]], resize_keyboard: true, is_persistent: true } }) });
}
async function answerCallback(env, callbackId, text = "") { return telegram(env, "answerCallbackQuery", { callback_query_id: callbackId, ...(text ? { text: String(text).slice(0, 180), show_alert: false } : {}) }); }
function inlineKeyboard(rows) { return { inline_keyboard: rows }; }
async function github(env, path, options = {}) {
  const response = await fetch("https://api.github.com/repos/" + REPO + path, { ...options, headers: { accept: "application/vnd.github+json", authorization: "Bearer " + env.GITHUB_ACTIONS_TOKEN, "content-type": "application/json", "user-agent": "SYNORA-Telegram-Inbox-Preview", "x-github-api-version": "2022-11-28", ...(options.headers || {}) }, signal: AbortSignal.timeout(15000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("GitHub درخواست را نپذیرفت (HTTP " + response.status + ").");
  return data;
}
async function listProjects(env) {
  const issues = [];
  for (const state of ["open", "closed"]) {
    const page = await github(env, "/issues?state=" + state + "&per_page=100&sort=updated&direction=desc");
    for (const issue of Array.isArray(page) ? page : []) if (isProjectIssue(issue)) issues.push(issue);
  }
  const unique = new Map(issues.map((issue) => [issue.number, issue]));
  return [...unique.values()].sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
}
async function getProject(env, number) {
  const issue = await github(env, "/issues/" + encodeURIComponent(number));
  if (!isProjectIssue(issue)) throw new Error("این Issue یک Project Thread معتبر SYNORA نیست.");
  return issue;
}
async function createProject(env, chatId, userId, name) {
  const clean = String(name || "").trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 120) throw new Error("نام پروژه خالی یا بیش از حد طولانی است.");
  const body = [PROJECT_MARKER, telegramChatMarker(chatId), "", "# Project Thread", "", "این Issue هویت پایدار پروژه است. درخواست‌های بعدی در همین Issue ثبت می‌شوند.", "", "- شناسه پروژه: synora-project-" + crypto.randomUUID(), "- مالک ثبت‌کننده: " + OWNER, "- شناسه تلگرام ثبت‌کننده: " + String(userId || "unknown"), "- وضعیت: فعال"].join("\n");
  return github(env, "/issues", { method: "POST", body: JSON.stringify({ title: "[SYNORA-PROJECT] " + clean, body }) });
}
async function addComment(env, issueNumber, body) { return github(env, "/issues/" + encodeURIComponent(issueNumber) + "/comments", { method: "POST", body: JSON.stringify({ body: String(body).slice(0, 60000) }) }); }
async function closeProject(env, issueNumber) { return github(env, "/issues/" + encodeURIComponent(issueNumber), { method: "PATCH", body: JSON.stringify({ state: "closed", state_reason: "completed" }) }); }
function projectListText(projects, page) {
  const pages = pageCount(projects.length), current = Math.min(Math.max(0, page), pages - 1), slice = projects.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  if (!slice.length) return "هنوز Project Thread فعالی در SYNORA ثبت نشده است.";
  return "پروژه‌های گیت‌هاب — صفحه " + (current + 1) + " از " + pages + "\n\n" + slice.map((p, i) => (current * PAGE_SIZE + i + 1) + ". " + projectName(p) + " · " + projectStatus(p) + " · Issue #" + p.number).join("\n");
}
function projectListKeyboard(projects, page) {
  const pages = pageCount(projects.length), current = Math.min(Math.max(0, page), pages - 1), slice = projects.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const rows = slice.map((p) => [{ text: projectName(p).slice(0, 55) + " · #" + p.number, callback_data: "synora:project:view:" + p.number }]);
  const nav = [];
  if (current > 0) nav.push({ text: "‹ قبلی", callback_data: "synora:project:list:" + (current - 1) });
  if (current + 1 < pages) nav.push({ text: "بعدی ›", callback_data: "synora:project:list:" + (current + 1) });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "ثبت پروژه جدید", callback_data: "synora:project:new" }]);
  return inlineKeyboard(rows);
}
async function showProjects(env, chatId, page = 0) { const projects = await listProjects(env); return send(env, chatId, projectListText(projects, page), projectListKeyboard(projects, page)); }
async function showProject(env, chatId, number) {
  const issue = await getProject(env, number);
  return send(env, chatId, "پروژه: " + projectName(issue) + "\nوضعیت: " + projectStatus(issue) + "\nProject Issue: #" + issue.number + "\nGitHub: " + issue.html_url + "\n\nتاریخچه و گزارش‌ها در همین Issue نگهداری می‌شوند.", inlineKeyboard([[{ text: "افزودن به پروژه / ادامه پروژه", callback_data: "synora:project:add:" + issue.number }], [{ text: "به‌روزرسانی وضعیت", callback_data: "synora:project:view:" + issue.number }], [{ text: "حذف پروژه", callback_data: "synora:project:delete:" + issue.number }], [{ text: "بازگشت به فهرست", callback_data: "synora:project:list:0" }]]));
}
async function createExecutionIssue(env, project, chatId, userId, requestId, prompt) {
  const clean = String(prompt || "").trim();
  const body = ["<!-- SYNORA_MANUS_REQUEST -->", telegramChatMarker(chatId), projectMarker(project.number), "<!-- SYNORA_REQUEST_ID:" + requestId + " -->", "", "این Issue اجرایی فرعی است و پروژه مستقل نیست.", "Project Thread: #" + project.number + " (" + project.html_url + ")", "شناسه فرستنده تلگرام: " + String(userId || "unknown"), "", "## درخواست پروژه", clean, "", "پس از اجرا، نتیجه باید در همین Project Thread نیز ثبت شود."].join("\n");
  return github(env, "/issues", { method: "POST", body: JSON.stringify({ title: "[SYNORA] ادامه پروژه " + projectName(project) + " · " + requestId.slice(0, 12), body }) });
}
async function continueProject(env, chatId, userId, issueNumber, requestId, prompt) {
  const requestKey = REQUEST_PREFIX + String(requestId), existing = await env.SYNORA_HISTORY.get(requestKey);
  if (existing) return { duplicate: true, state: existing };
  const project = await getProject(env, issueNumber), clean = String(prompt || "").trim();
  if (!clean || clean.length > 12000) throw new Error("متن درخواست خالی یا بیش از حد طولانی است.");
  await env.SYNORA_HISTORY.put(requestKey, JSON.stringify({ state: "received", project_issue: issueNumber, at: new Date().toISOString() }));
  await addComment(env, issueNumber, ["## درخواست جدید از Telegram", "", "- شناسه درخواست: `" + requestId + "`", "- وضعیت: دریافت شد / در حال اجرا", "- فرستنده: " + String(userId || "unknown"), "", clean].join("\n"));
  try {
    const execution = await createExecutionIssue(env, project, chatId, userId, requestId, clean);
    await env.SYNORA_HISTORY.put(requestKey, JSON.stringify({ state: "running", project_issue: issueNumber, execution_issue: execution.number, at: new Date().toISOString() }));
    await addComment(env, issueNumber, "وضعیت درخواست `" + requestId + "`: در حال اجرا در Issue فرعی #" + execution.number + ".");
    return { execution: execution.number };
  } catch (error) {
    await env.SYNORA_HISTORY.put(requestKey, JSON.stringify({ state: "failed", project_issue: issueNumber, error: String(error?.message || error).slice(0, 300), at: new Date().toISOString() }));
    await addComment(env, issueNumber, "وضعیت درخواست `" + requestId + "`: ناموفق — " + String(error?.message || error).slice(0, 300));
    throw error;
  }
}
async function createInboxIssue(env, chatId, userId, prompt) {
  const clean = String(prompt || "").trim();
  if (!clean || clean.length > 12000) throw new Error("متن درخواست خالی یا بیش از حد طولانی است.");
  const body = ["<!-- SYNORA_TELEGRAM_INBOX -->", telegramChatMarker(chatId), "", "درخواست ثبت‌شده از گروه تلگرام SYNORA.", "شناسه فرستنده تلگرام: " + String(userId || "unknown"), "", "## متن درخواست", clean, "", "## دستورالعمل مرحله بعد", "این Issue فقط صندوق ورودی است و نباید مستقیماً به Manus ارسال شود.", "ChatGPT باید درخواست را بررسی کند و در صورت قابل اجرا بودن، یک Issue جداگانه با عنوانی شامل [SYNORA] ایجاد کند.", "در بدنه Issue اجرایی، نشانگر <!-- SYNORA_MANUS_REQUEST --> و نشانگر تلگرام بالا را عیناً حفظ کن تا پل موجود آن را اجرا و نتیجه را به تلگرام بازگرداند."].join("\n");
  return github(env, "/issues", { method: "POST", body: JSON.stringify({ title: "[SYNORA-INBOX] " + clean.replace(/\s+/g, " ").slice(0, 100), body }) });
}
async function handleCallback(query, env) {
  const chatId = query?.message?.chat?.id;
  if (!chatId || String(chatId) !== PAIRED_CHAT_ID || await env.SYNORA_HISTORY.get(PAIR_KEY) !== String(chatId)) return { ignored: true };
  await answerCallback(env, query.id);
  const data = String(query.data || "").split(":"), action = data[2];
  if (data[0] !== "synora" || data[1] !== "project") return { ignored: true };
  if (action === "list") { await showProjects(env, chatId, Number(data[3]) || 0); return { ok: true }; }
  if (action === "new") { await env.SYNORA_HISTORY.put(PENDING_PREFIX + String(chatId), "new-project", { expirationTtl: 600 }); await send(env, chatId, "نام پروژه را در پیام بعدی بفرست."); return { awaiting_project: true }; }
  const number = Number(data[3]);
  if (!Number.isSafeInteger(number) || number < 1) return { ignored: true };
  if (action === "view") { await showProject(env, chatId, number); return { project: number }; }
  if (action === "add") { await env.SYNORA_HISTORY.put(PENDING_PREFIX + String(chatId), "project:" + number, { expirationTtl: 900 }); await send(env, chatId, "متن درخواست ادامه یا قابلیت جدید را بفرست. این درخواست در همان Project Issue ثبت و سپس از مسیر Preview اجرا می‌شود."); return { awaiting_project_request: number }; }
  if (action === "delete") { const issue = await getProject(env, number); await send(env, chatId, "خلاصه حذف پروژه:\n" + projectName(issue) + " · Issue #" + issue.number + "\n\nاین عمل فقط پروژه را از فهرست فعال خارج و Issue را می‌بندد؛ مخزن و فایل‌ها حذف نمی‌شوند.", inlineKeyboard([[{ text: "تأیید حذف و بستن Issue", callback_data: "synora:project:confirm-delete:" + number }], [{ text: "لغو", callback_data: "synora:project:view:" + number }]])); return { delete_confirmation: number }; }
  if (action === "confirm-delete") { await closeProject(env, number); await send(env, chatId, "پروژه حذف دائمی نشد؛ فقط از فهرست فعال خارج و Project Issue #" + number + " بسته شد."); return { deleted: number }; }
  return { ignored: true };
}
async function handleUpdate(update, env) {
  if (update?.callback_query) {
    const updateKey = UPDATE_PREFIX + String(update.update_id);
    if (!Number.isSafeInteger(Number(update.update_id)) || await env.SYNORA_HISTORY.get(updateKey)) return { duplicate: true };
    await env.SYNORA_HISTORY.put(updateKey, "seen", { expirationTtl: 86400 });
    return handleCallback(update.callback_query, env);
  }
  const message = update?.message, chat = message?.chat, chatId = chat?.id, userId = message?.from?.id, text = typeof message?.text === "string" ? message.text.trim() : "";
  if (!Number.isSafeInteger(Number(update?.update_id)) || !chatId || !["group", "supergroup"].includes(chat.type) || !text || message?.from?.is_bot) return { ignored: true };
  const updateKey = UPDATE_PREFIX + String(update.update_id);
  if (await env.SYNORA_HISTORY.get(updateKey)) return { duplicate: true };
  await env.SYNORA_HISTORY.put(updateKey, "seen", { expirationTtl: 86400 });
  if (/^\/pair(?:@\w+)?\s+/i.test(text)) { const code = text.replace(/^\/pair(?:@\w+)?\s*/i, "").trim(); if (!equalSecret(code, env.TELEGRAM_PAIRING_CODE) || String(chatId) !== PAIRED_CHAT_ID) return { ignored: true }; await env.SYNORA_HISTORY.put(PAIR_KEY, String(chatId)); await send(env, chatId, "اتصال گروه با صندوق ورودی SYNORA برقرار شد. از «پروژه‌های گیت‌هاب» برای مدیریت Project Threadها استفاده کن."); return { paired: true }; }
  const paired = await env.SYNORA_HISTORY.get(PAIR_KEY);
  if (!paired || paired !== String(chatId) || String(chatId) !== PAIRED_CHAT_ID) return { ignored: true };
  if (/^\/(?:start|help)(?:@\w+)?$/i.test(text)) { await send(env, chatId, "SYNORA آماده است. «پروژه‌های گیت‌هاب» برای فهرست و ادامه پروژه‌هاست؛ «درخواست جدید» برای Inbox عمومی."); return { ok: true }; }
  if (text === "پروژه‌های گیت‌هاب" || /^\/projects(?:@\w+)?$/i.test(text)) { await showProjects(env, chatId); return { projects: true }; }
  const pendingKey = PENDING_PREFIX + String(chatId), pending = await env.SYNORA_HISTORY.get(pendingKey);
  if (pending === "new-project") { await env.SYNORA_HISTORY.delete(pendingKey); const project = await createProject(env, chatId, userId, text); await send(env, chatId, "Project Thread ساخته شد: " + projectName(project) + " · Issue #" + project.number + "\n" + project.html_url); return { project: project.number }; }
  if (pending?.startsWith("project:")) { await env.SYNORA_HISTORY.delete(pendingKey); const result = await continueProject(env, chatId, userId, Number(pending.slice("project:".length)), "tg-" + String(update.update_id), text); if (result.duplicate) { await send(env, chatId, "این درخواست قبلاً ثبت شده و دوباره اجرا نمی‌شود."); return result; } await send(env, chatId, "درخواست در Project Issue ثبت شد و برای اجرا به Issue فرعی #" + result.execution + " ارجاع شد."); return result; }
  if (/^\/ask(?:@\w+)?(?:\s|$)/i.test(text)) { const prompt = text.replace(/^\/ask(?:@\w+)?\s*/i, "").trim(); if (!prompt) { await env.SYNORA_HISTORY.put(pendingKey, "inbox", { expirationTtl: 600 }); await send(env, chatId, "متن درخواستت را در پیام بعدی بفرست."); return { awaiting: true }; } const issue = await createInboxIssue(env, chatId, userId, prompt); await send(env, chatId, "درخواست در صندوق ورودی ثبت شد: #" + issue.number + "\n" + issue.html_url); return { issue: issue.number }; }
  if (text === "درخواست جدید") { await env.SYNORA_HISTORY.put(pendingKey, "inbox", { expirationTtl: 600 }); await send(env, chatId, "متن درخواست را در پیام بعدی بفرست."); return { awaiting: true }; }
  if (pending === "inbox") { await env.SYNORA_HISTORY.delete(pendingKey); const issue = await createInboxIssue(env, chatId, userId, text); await send(env, chatId, "درخواست در صندوق ورودی ثبت شد: #" + issue.number + "\n" + issue.html_url); return { issue: issue.number }; }
  return { ignored: true };
}
export { PROJECT_MARKER, isProjectIssue, projectName, projectStatus, pageCount };
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, service: "SYNORA Telegram Inbox Preview", mode: "inbox-and-projects" });
    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") return json({ ok: false, error: "Not found." }, 404);
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_PAIRING_CODE || !env.GITHUB_ACTIONS_TOKEN || !env.SYNORA_HISTORY) return json({ ok: false, error: "Telegram inbox is not configured." }, 503);
    if (!equalSecret(request.headers.get("x-telegram-bot-api-secret-token") || "", env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "Unauthorized." }, 401);
    let update;
    try { update = await request.json(); } catch { return json({ ok: false, error: "Invalid update." }, 400); }
    try { return json({ ok: true, ...(await handleUpdate(update, env)) }); }
    catch (error) { const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id; if (chatId) { try { await send(env, chatId, "عملیات ناموفق بود: " + String(error?.message || "خطای نامشخص").slice(0, 240)); } catch {} } return json({ ok: false, error: "Could not process Telegram update." }, 500); }
  }
};

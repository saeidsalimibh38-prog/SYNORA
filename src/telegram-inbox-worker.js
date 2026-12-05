const REPO = "saeidsalimibh38-prog/SYNORA";
const PAIR_KEY = "telegram-inbox:paired-chat:v1";
const UPDATE_PREFIX = "telegram-inbox:update:";
const PENDING_PREFIX = "telegram-inbox:pending:";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
function equalSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function telegram(env, method, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) throw new Error("Telegram API request failed.");
  return data.result;
}
async function send(env, chatId, text, keyboard = true) {
  return telegram(env, "sendMessage", {
    chat_id: chatId, text: String(text).slice(0, 3900),
    ...(keyboard ? { reply_markup: { keyboard: [[{ text: "درخواست جدید" }]], resize_keyboard: true, is_persistent: true } } : {})
  });
}
async function createInboxIssue(env, chatId, userId, prompt) {
  const clean = String(prompt || "").trim();
  if (!clean || clean.length > 12000) throw new Error("متن درخواست خالی یا بیش از حد طولانی است.");
  const marker = "<!-- SYNORA_TELEGRAM_CHAT_ID:" + String(chatId) + " -->";
  const body = [
    "<!-- SYNORA_TELEGRAM_INBOX -->",
    marker,
    "",
    "درخواست ثبت‌شده از گروه تلگرام SYNORA.",
    "شناسه فرستنده تلگرام: " + String(userId || "unknown"),
    "",
    "## متن درخواست",
    clean,
    "",
    "## دستورالعمل مرحله بعد",
    "این Issue فقط صندوق ورودی است و نباید مستقیماً به Manus ارسال شود.",
    "ChatGPT باید درخواست را بررسی کند و در صورت قابل اجرا بودن، یک Issue جداگانه با عنوانی شامل [SYNORA] ایجاد کند.",
    "در بدنه Issue اجرایی، نشانگر <!-- SYNORA_MANUS_REQUEST --> و نشانگر تلگرام بالا را عیناً حفظ کند تا پل موجود آن را اجرا و نتیجه را به تلگرام بازگرداند."
  ].join("\n");
  const response = await fetch("https://api.github.com/repos/" + REPO + "/issues", {
    method: "POST",
    headers: { "accept": "application/vnd.github+json", "authorization": "Bearer " + env.GITHUB_ACTIONS_TOKEN, "content-type": "application/json", "user-agent": "SYNORA-Telegram-Inbox", "x-github-api-version": "2022-11-28" },
    body: JSON.stringify({ title: "[SYNORA-INBOX] " + clean.replace(/\s+/g, " ").slice(0, 100), body }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Number.isSafeInteger(Number(data.number))) throw new Error("GitHub نتوانست درخواست را ثبت کند (HTTP " + response.status + ").");
  return { number: Number(data.number), url: String(data.html_url || "") };
}
async function handleUpdate(update, env) {
  const message = update?.message;
  const chat = message?.chat;
  const chatId = chat?.id;
  const userId = message?.from?.id;
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  if (!Number.isSafeInteger(Number(update?.update_id)) || !chatId || !["group", "supergroup"].includes(chat.type) || !text || message?.from?.is_bot) return { ignored: true };
  const updateKey = UPDATE_PREFIX + String(update.update_id);
  if (await env.SYNORA_HISTORY.get(updateKey)) return { duplicate: true };
  await env.SYNORA_HISTORY.put(updateKey, "seen", { expirationTtl: 86400 });
  if (/^\/pair(?:@\w+)?\s+/i.test(text)) {
    const code = text.replace(/^\/pair(?:@\w+)?\s*/i, "").trim();
    if (!equalSecret(code, env.TELEGRAM_PAIRING_CODE)) return { ignored: true };
    await env.SYNORA_HISTORY.put(PAIR_KEY, String(chatId));
    await send(env, chatId, "اتصال گروه با صندوق ورودی SYNORA برقرار شد. برای ثبت درخواست، دکمه «درخواست جدید» را بزن یا /ask متن درخواست را بفرست.");
    return { paired: true };
  }
  const paired = await env.SYNORA_HISTORY.get(PAIR_KEY);
  if (!paired || paired !== String(chatId)) return { ignored: true };
  if (/^\/(?:start|help)(?:@\w+)?$/i.test(text)) {
    await send(env, chatId, "صندوق ورودی SYNORA آماده است. دکمه «درخواست جدید» را بزن و متن درخواست را در پیام بعدی بفرست. برای ثبت مستقیم هم از /ask متن درخواست استفاده کن.");
    return { ok: true };
  }
  if (/^\/ask(?:@\w+)?(?:\s|$)/i.test(text)) {
    const prompt = text.replace(/^\/ask(?:@\w+)?\s*/i, "").trim();
    if (!prompt) {
      await env.SYNORA_HISTORY.put(PENDING_PREFIX + String(chatId), "1", { expirationTtl: 600 });
      await send(env, chatId, "متن درخواستت را در پیام بعدی بفرست.");
      return { awaiting: true };
    }
    const issue = await createInboxIssue(env, chatId, userId, prompt);
    await send(env, chatId, "درخواست در صندوق ورودی ثبت شد: #" + issue.number + "\n" + issue.url + "\nپس از بررسی ChatGPT، در صورت تأیید از پل Manus اجرا می‌شود.");
    return { issue: issue.number };
  }
  if (text === "درخواست جدید") {
    await env.SYNORA_HISTORY.put(PENDING_PREFIX + String(chatId), "1", { expirationTtl: 600 });
    await send(env, chatId, "متن درخواست را در پیام بعدی بفرست.");
    return { awaiting: true };
  }
  if (await env.SYNORA_HISTORY.get(PENDING_PREFIX + String(chatId))) {
    await env.SYNORA_HISTORY.delete(PENDING_PREFIX + String(chatId));
    const issue = await createInboxIssue(env, chatId, userId, text);
    await send(env, chatId, "درخواست در صندوق ورودی ثبت شد: #" + issue.number + "\n" + issue.url + "\nاین مرحله فقط ثبت درخواست است؛ اجرای Manus پس از بررسی ChatGPT انجام می‌شود.");
    return { issue: issue.number };
  }
  return { ignored: true };
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") return json({ ok: true, service: "SYNORA Telegram Inbox Preview", mode: "inbox-only" });
    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") return json({ ok: false, error: "Not found." }, 404);
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_PAIRING_CODE || !env.GITHUB_ACTIONS_TOKEN || !env.SYNORA_HISTORY) return json({ ok: false, error: "Telegram inbox is not configured." }, 503);
    if (!equalSecret(request.headers.get("x-telegram-bot-api-secret-token") || "", env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "Unauthorized." }, 401);
    let update;
    try { update = await request.json(); } catch { return json({ ok: false, error: "Invalid update." }, 400); }
    try { return json({ ok: true, ...(await handleUpdate(update, env)) }); }
    catch (error) {
      const chatId = update?.message?.chat?.id;
      if (chatId) { try { await send(env, chatId, "ثبت درخواست ناموفق بود: " + String(error?.message || "خطای نامشخص").slice(0, 240)); } catch {} }
      return json({ ok: false, error: "Could not process Telegram update." }, 500);
    }
  }
};

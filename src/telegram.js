const TELEGRAM_API = "https://api.telegram.org";
const pendingRequests = new Map();

function required(name) {
  const value = process.env[name];
  if (!value) {
    const error = new Error(`Missing server configuration: ${name}`);
    error.status = 503;
    throw error;
  }
  return value;
}

function allowed(value, envName) {
  const entries = (process.env[envName] || "").split(",").map((item) => item.trim()).filter(Boolean);
  return entries.length > 0 && entries.includes(String(value));
}

async function telegram(method, payload) {
  const token = required("TELEGRAM_BOT_TOKEN");
  const response = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) {
    const error = new Error(data.description || `Telegram API error (${response.status})`);
    error.status = 502;
    throw error;
  }
  return data.result;
}

async function createInboxIssue({ chatId, userId, messageId, text }) {
  const token = required("GITHUB_TOKEN");
  const repository = required("GITHUB_REPOSITORY");
  const [owner, repo] = repository.split("/");
  if (!owner || !repo || repository.split("/").length !== 2) {
    throw new Error("GITHUB_REPOSITORY must use owner/repository format.");
  }

  const titleText = text.replace(/\s+/g, " ").trim().slice(0, 75) || "درخواست تلگرام";
  const body = [
    `<!-- SYNORA_TELEGRAM_INBOX chat_id=${chatId} user_id=${userId} message_id=${messageId} -->`,
    "",
    "## درخواست دریافتی از گروه تلگرام",
    "",
    text.trim(),
    "",
    "---",
    "این Issue فقط در صندوق ورودی ChatGPT قرار می‌گیرد.",
    "برای جلوگیری از اجرای خودکار، نشانگر SYNORA_MANUS_REQUEST در آن وجود ندارد."
  ].join("\n");

  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28"
    },
    body: JSON.stringify({ title: `[SYNORA-INBOX] ${titleText}`, body }),
    signal: AbortSignal.timeout(20000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.html_url) {
    const error = new Error(data.message || `GitHub issue creation failed (${response.status})`);
    error.status = 502;
    throw error;
  }
  return { number: data.number, url: data.html_url };
}

export async function handleTelegramUpdate(update) {
  const callback = update.callback_query;
  if (callback) {
    const chat = callback.message?.chat;
    const user = callback.from;
    if (!chat || !user || !allowed(chat.id, "TELEGRAM_ALLOWED_CHAT_IDS") || !allowed(user.id, "TELEGRAM_ALLOWED_USER_IDS")) {
      await telegram("answerCallbackQuery", { callback_query_id: callback.id, text: "دسترسی مجاز نیست.", show_alert: true });
      return;
    }
    if (callback.data === "synora:new_request") {
      await telegram("answerCallbackQuery", { callback_query_id: callback.id });
      const prompt = await telegram("sendMessage", {
        chat_id: chat.id,
        text: "متن درخواستت را در پاسخ به همین پیام بفرست. برای لغو، /cancel را ارسال کن.",
        reply_markup: { force_reply: true, selective: true }
      });
      pendingRequests.set(`${chat.id}:${user.id}`, prompt.message_id);
    }
    return;
  }

  const message = update.message;
  if (!message?.chat || !message?.from) return;
  const { chat, from: user } = message;
  if (!allowed(chat.id, "TELEGRAM_ALLOWED_CHAT_IDS") || !allowed(user.id, "TELEGRAM_ALLOWED_USER_IDS")) {
    if (message.text?.startsWith("/")) {
      await telegram("sendMessage", { chat_id: chat.id, text: "این ربات برای این کاربر یا گروه مجاز نشده است." });
    }
    return;
  }

  const text = typeof message.text === "string" ? message.text.trim() : "";
  if (text === "/start" || text === "/new") {
    await telegram("sendMessage", {
      chat_id: chat.id,
      text: "درخواستت را از طریق SYNORA ثبت کن. پس از ثبت، ChatGPT آن را از صندوق GitHub بررسی می‌کند.",
      reply_markup: { inline_keyboard: [[{ text: "ثبت درخواست جدید", callback_data: "synora:new_request" }]] }
    });
    return;
  }
  if (text === "/cancel") {
    pendingRequests.delete(`${chat.id}:${user.id}`);
    await telegram("sendMessage", { chat_id: chat.id, text: "ثبت درخواست لغو شد." });
    return;
  }

  const key = `${chat.id}:${user.id}`;
  const expectedReplyId = pendingRequests.get(key);
  if (!expectedReplyId || message.reply_to_message?.message_id !== expectedReplyId) return;
  if (!text || text.startsWith("/")) {
    await telegram("sendMessage", { chat_id: chat.id, text: "لطفاً متن درخواست را به‌صورت پیام متنی و در پاسخ به پیام ربات بفرست." });
    return;
  }

  pendingRequests.delete(key);
  try {
    const issue = await createInboxIssue({ chatId: chat.id, userId: user.id, messageId: message.message_id, text });
    await telegram("sendMessage", {
      chat_id: chat.id,
      text: `درخواست در صندوق SYNORA ثبت شد.\nشماره: #${issue.number}\n${issue.url}\n\nاین درخواست هنوز به Manus ارسال نشده است؛ ابتدا باید توسط ChatGPT بررسی شود.`
    });
  } catch (error) {
    pendingRequests.set(key, expectedReplyId);
    await telegram("sendMessage", { chat_id: chat.id, text: `ثبت درخواست ناموفق بود: ${error.message}` });
    throw error;
  }
}

export async function replyToTelegramInbox({ issueNumber, message }) {
  if (!Number.isInteger(issueNumber) || issueNumber < 1) {
    const error = new Error("A valid issue_number is required.");
    error.status = 400;
    throw error;
  }
  if (typeof message !== "string" || !message.trim()) {
    const error = new Error("A non-empty message is required.");
    error.status = 400;
    throw error;
  }

  const token = required("GITHUB_TOKEN");
  const repository = required("GITHUB_REPOSITORY");
  const [owner, repo] = repository.split("/");
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28"
    },
    signal: AbortSignal.timeout(15000)
  });
  const issue = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(issue.message || `GitHub issue lookup failed (${response.status})`);
    error.status = 502;
    throw error;
  }

  const marker = issue.body?.match(/<!-- SYNORA_TELEGRAM_INBOX chat_id=(-?\d+) user_id=(\d+) message_id=(\d+) -->/);
  if (!marker || !issue.title?.startsWith("[SYNORA-INBOX]")) {
    const error = new Error("The issue is not a valid SYNORA Telegram inbox item.");
    error.status = 400;
    throw error;
  }

  const chatId = Number(marker[1]);
  const sent = await telegram("sendMessage", { chat_id: chatId, text: message.trim().slice(0, 4000) });
  await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${issueNumber}/comments`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28"
    },
    body: JSON.stringify({ body: `پاسخ به گروه تلگرام ارسال شد. Telegram message ID: ${sent.message_id}` }),
    signal: AbortSignal.timeout(15000)
  });
  return { ok: true, issue_number: issueNumber, telegram_message_id: sent.message_id };
}

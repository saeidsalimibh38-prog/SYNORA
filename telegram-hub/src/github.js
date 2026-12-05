// Telegram inbox relay: GitHub is the auditable handoff between ChatGPT review and Manus execution.
const REPOSITORY = "saeidsalimibh38-prog/SYNORA";

function bridgeError(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

export async function createTelegramInboxIssue(env, { job, chatId, ownerId, text }) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    throw bridgeError("GITHUB_BRIDGE_NOT_CONFIGURED");
  }
  const prompt = String(text || "").trim();
  if (!prompt || prompt.length > 12000) throw bridgeError("INVALID_GITHUB_BRIDGE_REQUEST");
  const title = "[SYNORA-INBOX] " + prompt.replace(/\s+/g, " ").slice(0, 150);
  const body = [
    "<!-- SYNORA_TELEGRAM_INBOX -->",
    "<!-- SYNORA_TELEGRAM_CHAT_ID:" + String(chatId) + " -->",
    "<!-- SYNORA_JOB_ID:" + String(job?.id || "") + " -->",
    "",
    "درخواست از گروه خصوصی SYNORA ثبت شده است.",
    "شناسه کاربر تلگرام: " + String(ownerId || "unknown"),
    "شناسه درخواست SYNORA: " + String(job?.id || "unknown"),
    "",
    "## درخواست کاربر",
    prompt,
    "",
    "## گردش کار",
    "این Issue صندوق ورودی است و نباید مستقیماً توسط Manus اجرا شود.",
    "ChatGPT باید محتوای درخواست را بررسی کند، پرسش‌های ضروری را روشن کند و خلاصه/برنامه اجرایی خود را به‌صورت Comment در همین Issue ثبت کند.",
    "پس از تأیید، برای اجرای Manus یک Issue جداگانه با عنوان دارای برچسب اجرایی SYNORA ایجاد شود و نشانگر اجرایی مخصوص Manus به‌همراه نشانگر Telegram chat ID بالا در بدنه آن قرار گیرد.",
    "لینک Issue اجرایی و نتیجه نهایی Manus باید به گروه تلگرام بازگردند."
  ].join("\n");

  const response = await fetch("https://api.github.com/repos/" + REPOSITORY + "/issues", {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: "Bearer " + token.trim(),
      "content-type": "application/json",
      "user-agent": "SYNORA-Telegram-Hub",
      "x-github-api-version": "2022-11-28"
    },
    body: JSON.stringify({ title, body }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Number.isSafeInteger(Number(data.number)) || typeof data.html_url !== "string") {
    throw bridgeError("GITHUB_ISSUE_CREATE_FAILED", response.status);
  }
  return { number: Number(data.number), url: data.html_url };
}

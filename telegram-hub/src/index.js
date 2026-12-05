import { HubState } from "./state.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
});

function constantTimeEqual(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string" || !actual || actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

function isOwnerMessage(message, env) {
  return message?.chat
    && String(message.chat.id) === String(env.TELEGRAM_ALLOWED_CHAT_ID)
    && String(message.from?.id) === String(env.TELEGRAM_OWNER_USER_ID)
    && !message.from?.is_bot
    && ["group", "supergroup"].includes(message.chat.type);
}

async function telegramSend(env, chatId, text) {
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: String(text).slice(0, 3900) }),
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) throw new Error("telegram_delivery_failed");
  return result.result;
}

function cleanRequestText(text) {
  return String(text || "")
    .replace(/^@\w+\s+/, "")
    .replace(/^\/(?:ask|start|help)(?:@\w+)?\s*/i, "")
    .trim();
}

async function acceptRequest(message, update, env) {
  const text = cleanRequestText(message.text);
  if (!text) {
    await telegramSend(env, message.chat.id, "درخواستت را بعد از دستور /ask بنویس یا متن درخواست را مستقیم بفرست.");
    return { accepted: false, reason: "empty_request" };
  }
  if (text.length > 12000) {
    await telegramSend(env, message.chat.id, "متن درخواست بیش از حد طولانی است. لطفاً آن را کوتاه‌تر یا به چند بخش تقسیم کن.");
    return { accepted: false, reason: "request_too_long" };
  }

  const id = env.HUB_STATE.idFromName("private-owner-hub-v1");
  const stub = env.HUB_STATE.get(id);
  const response = await stub.fetch("https://hub-state/intake", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      updateId: update.update_id,
      chatId: message.chat.id,
      ownerId: message.from.id,
      text
    })
  });
  const saved = await response.json().catch(() => ({}));
  if (!response.ok || saved.ok !== true || !saved.job) throw new Error("job_persistence_failed");

  const note = saved.duplicate
    ? "این پیام قبلاً ثبت شده است. شناسه درخواست: " + saved.job.id
    : "درخواستت با موفقیت ثبت شد. شناسه: " + saved.job.id + "\nدر مرحله بعد، موتور برنامه‌ریزی و عامل اجرایی به آن متصل می‌شود.";
  await telegramSend(env, message.chat.id, note);
  return { accepted: true, duplicate: Boolean(saved.duplicate), jobId: saved.job.id };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "SYNORA Telegram Hub", version: "1.0.0", mode: "private-intake-preview" });
    }

    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") {
      return json({ ok: false, error: "not_found" }, 404);
    }

    const required = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_ALLOWED_CHAT_ID", "TELEGRAM_OWNER_USER_ID", "HUB_STATE"];
    if (required.some(key => !env[key])) return json({ ok: false, error: "not_configured" }, 503);

    const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
    if (!constantTimeEqual(suppliedSecret, env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "unauthorized" }, 401);

    let update;
    try { update = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }

    const message = update?.message;
    if (!Number.isSafeInteger(Number(update?.update_id)) || !isOwnerMessage(message, env)) {
      // Ignore messages from every other user or chat without disclosing configuration.
      return json({ ok: true, ignored: true });
    }

    const raw = String(message.text || "").trim();
    if (!raw) {
      await telegramSend(env, message.chat.id, "فعلاً دریافت درخواست متنی فعال است. پشتیبانی امن از فایل‌ها در مرحله بعد اضافه می‌شود.");
      return json({ ok: true, ignored: true, reason: "unsupported_message_type" });
    }

    if (/^\/(?:start|help)(?:@\w+)?$/i.test(raw)) {
      await telegramSend(env, message.chat.id, "SYNORA آماده دریافت درخواست است. متن درخواست را مستقیم بفرست یا از /ask متن درخواست استفاده کن.");
      return json({ ok: true, help: true });
    }

    try {
      const result = await acceptRequest(message, update, env);
      return json({ ok: true, ...result });
    } catch {
      // Return 500 so Telegram retries. The Durable Object intake is idempotent:
      // a retry reuses the already-created job instead of creating a duplicate.
      return json({ ok: false, error: "intake_temporarily_unavailable" }, 500);
    }
  }
};

export { HubState };

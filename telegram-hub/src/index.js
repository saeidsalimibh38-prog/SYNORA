import { HubState } from "./state.js";
import { createManusTask, getManusTaskDetail, getManusTaskMessages } from "./manus.js";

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
  return String(text || "").replace(/^@\w+\s+/, "").replace(/^\/(?:ask|start|help|status)(?:@\w+)?\s*/i, "").trim();
}

async function stateRequest(env, path, method = "GET", body) {
  const stub = env.HUB_STATE.get(env.HUB_STATE.idFromName("private-owner-hub-v1"));
  const response = await stub.fetch("https://hub-state" + path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) throw new Error("hub_state_request_failed");
  return data;
}

async function submitToManus(job, env) {
  const claim = await stateRequest(env, "/jobs/" + job.id + "/claim", "POST", {});
  if (!claim.acquired) return claim.job;
  try {
    const created = await createManusTask(env, {
      text: job.text,
      title: job.text.replace(/\s+/g, " ").slice(0, 100) || "SYNORA task"
    });
    if (!created.task_id) throw new Error("MANUS_TASK_ID_MISSING");
    const saved = await stateRequest(env, "/jobs/" + job.id + "/dispatch", "POST", {
      taskId: created.task_id,
      taskUrl: created.task_url
    });
    return saved.job;
  } catch (error) {
    await stateRequest(env, "/jobs/" + job.id + "/failure", "POST", {
      errorCode: error.code || "MANUS_SUBMISSION_FAILED"
    }).catch(() => {});
    throw error;
  }
}

async function reportStatus(message, env) {
  const jobId = cleanRequestText(message.text);
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
    await telegramSend(env, message.chat.id, "برای بررسی وضعیت، شناسه درخواست را بفرست: /status شناسه");
    return;
  }
  const { job } = await stateRequest(env, "/jobs/" + jobId);
  if (String(job.chatId) !== String(message.chat.id) || String(job.ownerId) !== String(message.from.id)) {
    await telegramSend(env, message.chat.id, "درخواستی با این شناسه پیدا نشد.");
    return;
  }
  if (!job.taskId) {
    await telegramSend(env, message.chat.id, "وضعیت درخواست: " + job.state + (job.errorCode ? "\nکد خطا: " + job.errorCode : ""));
    return;
  }
  const [detail, events] = await Promise.all([
    getManusTaskDetail(env, job.taskId),
    getManusTaskMessages(env, job.taskId, { order: "desc", limit: 20 })
  ]);
  const task = detail.task || {};
  const latest = (events.messages || []).find(item => item.type === "assistant_message");
  const latestText = latest?.content || latest?.message?.content || "";
  const statusText = ({ running: "در حال اجرا", waiting: "منتظر پاسخ یا تأیید", stopped: "متوقف‌شده / نتیجه آماده بررسی", error: "خطا" })[task.status] || task.status || "نامشخص";
  const output = [
    "وضعیت درخواست " + job.id + ": " + statusText,
    task.task_url || job.taskUrl || "",
    latestText ? "\nآخرین پیام Manus:\n" + String(latestText).slice(0, 2500) : ""
  ].filter(Boolean).join("\n");
  await telegramSend(env, message.chat.id, output);
}

async function acceptRequest(message, update, env) {
  const text = cleanRequestText(message.text);
  if (!text) {
    await telegramSend(env, message.chat.id, "درخواستت را به‌صورت متن بفرست.");
    return { accepted: false, reason: "empty_request" };
  }
  if (text.length > 12000) {
    await telegramSend(env, message.chat.id, "متن درخواست بیش از حد طولانی است. لطفاً آن را کوتاه‌تر یا به چند بخش تقسیم کن.");
    return { accepted: false, reason: "request_too_long" };
  }
  const saved = await stateRequest(env, "/intake", "POST", {
    updateId: update.update_id, chatId: message.chat.id, ownerId: message.from.id, text
  });
  if (saved.duplicate && saved.job?.taskId) {
    await telegramSend(env, message.chat.id, "این درخواست قبلاً به Manus سپرده شده است. شناسه: " + saved.job.id);
    return { accepted: true, duplicate: true, jobId: saved.job.id };
  }
  if (saved.duplicate && saved.job?.dispatchState === "dispatching") {
    await telegramSend(env, message.chat.id, "این درخواست در حال ارسال به Manus است. شناسه: " + saved.job.id);
    return { accepted: true, duplicate: true, jobId: saved.job.id };
  }
  const job = await submitToManus(saved.job, env);
  await telegramSend(env, message.chat.id,
    "درخواستت به Manus سپرده شد.\nشناسه SYNORA: " + job.id +
    "\nشناسه Manus: " + job.taskId +
    (job.taskUrl ? "\nپیگیری: " + job.taskUrl : "") +
    "\nبرای بررسی وضعیت: /status " + job.id
  );
  return { accepted: true, jobId: job.id, provider: "manus", taskId: job.taskId };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "SYNORA Telegram Hub", version: "1.1.0", mode: "telegram-to-manus-preview" });
    }
    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") {
      return json({ ok: false, error: "not_found" }, 404);
    }
    const required = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_ALLOWED_CHAT_ID", "TELEGRAM_OWNER_USER_ID", "HUB_STATE", "MANUS_API_KEY"];
    if (required.some(key => !env[key])) return json({ ok: false, error: "not_configured" }, 503);
    const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
    if (!constantTimeEqual(suppliedSecret, env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "unauthorized" }, 401);
    let update;
    try { update = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
    const message = update?.message;
    if (!Number.isSafeInteger(Number(update?.update_id)) || !isOwnerMessage(message, env)) return json({ ok: true, ignored: true });
    const raw = String(message.text || "").trim();
    if (!raw) {
      await telegramSend(env, message.chat.id, "فعلاً دریافت درخواست متنی فعال است. پشتیبانی از فایل‌ها در مرحله بعد اضافه می‌شود.");
      return json({ ok: true, ignored: true, reason: "unsupported_message_type" });
    }
    if (/^\/(?:start|help)(?:@\w+)?$/i.test(raw)) {
      await telegramSend(env, message.chat.id, "SYNORA آماده است. درخواستت را مستقیم بفرست. برای پیگیری از /status شناسه استفاده کن.");
      return json({ ok: true, help: true });
    }
    try {
      if (/^\/status(?:@\w+)?\s+/i.test(raw)) {
        await reportStatus(message, env);
        return json({ ok: true, status: true });
      }
      const result = await acceptRequest(message, update, env);
      return json({ ok: true, ...result });
    } catch (error) {
      const code = error.code || "REQUEST_FAILED";
      await telegramSend(env, message.chat.id, "در ارسال درخواست مشکلی پیش آمد. کد: " + code + "\nدرخواست ثبت شده و می‌توانیم آن را پیگیری کنیم.").catch(() => {});
      return json({ ok: true, error: code });
    }
  }
};

export { HubState };

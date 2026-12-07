import { HubState } from "./state.js";
import { createManusTask, sendManusTaskMessage, getManusTaskDetail, getManusTaskMessages, getManusTasks } from "./manus.js";
import { listProviders } from "./providers.js";
import { createAgentGateway } from "./core/agents.js";
import { dispatchIndependentResponseReview } from "./core/dispatcher.js";
import { parseBridgePrefix, parseProviderPrefix, parseUseCommand } from "./router.js";
import { planCoreRequest, prepareCoreExecution, resolveProjectForRequest, createWorkspaceGateway } from "./core/index.js";
import { writeManusProjectArtifacts } from "./core/workspace-writeback.js";
import { formatProviderAttribution } from "./attribution.js";
import { scopeDiagnosticsToJob } from "./diagnostics.js";
import { createTelegramInboxIssue, appendTelegramProjectIssueUpdate, closeTelegramProjectIssue, saveManusAttachmentsToGitHub, listManusTaskArtifactsFromGitHub, requestManusArchiveZip } from "./github.js";
import { validateArtifact } from "./artifact-validation.js";
import { dispatchIndependentArtifactReview } from "./artifact-review.js";
import { evaluateExecutionQuality, evaluateTextResponseQuality } from "./quality-engine.js";
import { requestSelfCorrection, MAX_SELF_CORRECTION_ATTEMPTS } from "./self-correction.js";
import { manusDeliveryIdentity } from "./delivery-identity.js";
import { buildManusProjectPrompt, isProjectExecutionIntent } from "./project-prompt.js";
import { runGuardianCheck, formatGuardianReport } from "./guardian.js";
import { extractLedgerFilename, isLedgerLookupRequest, selectLedgerJob } from "./ledger-intent.js";
import { selectFinalManusAttachments } from "./artifact-revisions.js";
import { requestExpectsArtifact } from "./artifact-intent.js";
import { resolveManusAttachments } from "./manus-attachments.js";
import { classifyTelegramEditFailure } from "./telegram-status.js";
import { isFreshManusCompletionEvent } from "./manus-events.js";
import { buildReplyHistory, buildReplyPrompt, isSynoraReply } from "./reply-context.js";
import { createTelegramCoreRequest } from "./core/telegram-adapter.js";
import { createHubRuntime } from "./core/runtime.js";
import { createHubPollScheduler } from "./core/poll-scheduler.js";
import { deliverHubJob } from "./core/delivery.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
});

let manusPublicKeyCache = { value: null, expiresAt: 0 };

function constantTimeEqual(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string" || !actual || actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

function isOwnerMessage(message, env) {
  const isOwner = message?.chat
    && String(message.from?.id) === String(env.TELEGRAM_OWNER_USER_ID)
    && !message.from?.is_bot;
  if (!isOwner) return false;
  if (["group", "supergroup"].includes(message.chat.type)) {
    return String(message.chat.id) === String(env.TELEGRAM_ALLOWED_CHAT_ID);
  }
  return message.chat.type === "private"
    && /^\/start\s+ledger_[0-9a-f-]{36}$/i.test(String(message.text || "").trim());
}

function buildCommandsHelp() {
  return [
    "📖 راهنمای فرمان‌های پیشرفته",
    "",
    "برای استفاده روزمره نیازی به فرمان نیست؛ درخواستت را مستقیم بنویس.",
    "",
    "تنظیم عامل:",
    "/models — مشاهده عامل‌های آماده.",
    "/use — مشاهده عامل فعلی و راهنمای تغییر آن.",
    "/use auto — انتخاب خودکار عامل (حالت پیشنهادی).",
    "انتخاب مستقیم در ابتدای پیام: «جمینی متن»، «گروک متن»، «ان روتر متن» یا «مانوس درخواست». فقط کلمه اول مسیر را تعیین می‌کند.",
    "/use manus یا /use gemini یا /use groq یا /use groq یا /use openrouter — انتخاب دستی، در صورت فعال بودن.",
    "",
    "پیگیری:",
    "/status JOB_ID — بررسی یک درخواست با شناسه پیگیری.",
    "/ledger JOB_ID — گزارش یکپارچه مراحل اجرا، کنترل کیفیت و رسیدهای تحویل.",
    "/recover JOB_ID — بازیابی امن نتیجه از همان Task موجود Manus، بدون ساخت Task تازه.",
    "/commands_check — بررسی ثبت فرمان‌های بات در گروه.",
    "/workspace — فهرست پروژه‌های ذخیره‌شده در Workspace.",
    "/workspace SLUG — مشاهده مشخصات یک پروژه ذخیره‌شده.",
    "/guardian — بررسی فوری سلامت SYNORA.",
    "/guardian status — وضعیت پایش خودکار و آخرین اجرای زمان‌بندی‌شده.",
    "/guardian on یا /guardian off — روشن یا خاموش‌کردن پایش خودکار.",
    "",
    "آرشیو خروجی Manus در Preview:",
    "/archive_latest — آرشیو آخرین Task متوقف‌شده.",
    "/archive_task TASK_ID — آرشیو Task مشخص.",
    "/archive_status TASK_ID — مشاهده فایل‌های آرشیوشده.",
    "/archive_zip TASK_ID — ساخت بسته ZIP از همه فایل‌های Task.",
    "",
    "این فرمان‌های آرشیو Task جدید نمی‌سازند و به Production دست نمی‌زنند. Task باید متوقف شده و فایل قابل دانلود داشته باشد."
  ].join("\\n");
}

function mainKeyboard() {
  return { inline_keyboard: [
    [{ text: "💬 انجام کار و گفت‌وگو", callback_data: "menu:work" }],
    [{ text: "📁 پروژه‌های من", callback_data: "menu:projects" }],
    [{ text: "📊 پیگیری و دریافت خروجی", callback_data: "menu:tracking" }],
    [{ text: "⚙️ ابزارها و تنظیمات", callback_data: "menu:tools" }]
  ] };
}

// Hierarchical reply-keyboard pages; leaf selections retain existing project/provider callbacks.
function persistentKeyboard(page = "home", env = null) {
  const available = env ? listProviders(env).filter(item => item.available && ["manus", "gemini", "groq", "openrouter"].includes(item.id)) : [];
  const providerLabels = available.map(item => ({ manus: "🟣 Manus", gemini: "🔵 Gemini", groq: "🟢 Groq", openrouter: "🟠 OpenRouter" })[item.id]);
  const pages = {
    home: [[{ text: "💬 گفت‌وگو" }], [{ text: "📁 پروژه‌ها" }, { text: "📊 پیگیری" }], [{ text: "⚙️ ابزارها" }, { text: "📖 راهنما" }]],
    projects: [[{ text: "📄 فهرست پروژه‌های SYNORA" }], [{ text: "🐙 پروژه‌های GitHub" }, { text: "🆕 ساخت پروژه" }], [{ text: "📌 پروژه فعال" }, { text: "🗂 پروژه‌های Workspace" }], [{ text: "↩️ بازگشت به خانه" }, { text: "🏠 خانه" }]],
    tracking: [[{ text: "📊 گزارش آخر" }, { text: "🧾 درخواست‌های اخیر" }], [{ text: "🔎 راهنمای پیگیری" }, { text: "📚 راهنمای گزارش کامل" }], [{ text: "📈 وضعیت پروژه‌ها" }, { text: "📦 آرشیو و ZIP" }], [{ text: "↩️ بازگشت به خانه" }, { text: "🏠 خانه" }]],
    tools: [[{ text: "🧠 عامل‌ها و انتخاب مدل" }], [{ text: "🔗 پل GitHub" }, { text: "🛡 Guardian" }], [{ text: "🔎 بررسی سلامت" }, { text: "🛠 بررسی فرمان‌ها" }], [{ text: "📖 راهنما" }], [{ text: "↩️ بازگشت به خانه" }, { text: "🏠 خانه" }]],
    archive: [[{ text: "📦 راهنمای ساخت ZIP" }, { text: "📂 فایل‌های آرشیوشده" }], [{ text: "🗃 آرشیو یک Task" }, { text: "⏱ آرشیو آخرین Task" }], [{ text: "↩️ بازگشت به پیگیری" }, { text: "🏠 خانه" }]],
    agents: [...providerLabels.map(text => [{ text }]), [{ text: "🤖 انتخاب خودکار" }], [{ text: "↩️ بازگشت به ابزارها" }, { text: "🏠 خانه" }]]
  };
  return { keyboard: pages[page] || pages.home, resize_keyboard: true, is_persistent: true, one_time_keyboard: false, input_field_placeholder: "درخواستت را برای SYNORA بنویس..." };
}

function guardianControlKeyboard(enabled) {
  return { inline_keyboard: [
    [{ text: enabled ? "⏸ خاموش‌کردن پایش خودکار" : "▶️ روشن‌کردن پایش خودکار", callback_data: "guardian:toggle" }],
    [{ text: "🔄 بررسی فوری سلامت", callback_data: "guardian:run" }],
    [{ text: "🔃 تازه‌سازی وضعیت", callback_data: "guardian:panel" }],
    [{ text: "🏠 بازگشت به صفحه اصلی", callback_data: "menu:home" }]
  ] };
}

function formatGuardianAutoStatus(control, latest) {
  const enabled = control?.enabled !== false;
  const lines = [
    "🛡 تنظیمات پایش خودکار Guardian",
    "وضعیت: " + (enabled ? "🟢 روشن" : "⏸ خاموش"),
    "برنامه: Cron هر ۵ دقیقه اجرا می‌شود؛ بررسی سلامت حداکثر هر ۱۵ دقیقه انجام می‌شود.",
    "", "آخرین اجرای زمان‌بندی‌شده:"
  ];
  if (!latest) lines.push("هنوز اجرای زمان‌بندی‌شده‌ای ثبت نشده است.");
  else {
    lines.push("نتیجه اجرا: " + String(latest.status || "نامشخص"));
    lines.push("وضعیت سلامت: " + String(latest.reportStatus || "ثبت نشده"));
    lines.push("زمان تلاش: " + (latest.attemptedAt ? new Date(latest.attemptedAt).toISOString() : "نامشخص"));
    if (latest.checkedAt) lines.push("زمان بررسی: " + new Date(latest.checkedAt).toISOString());
    lines.push("هشدار: " + (latest.notification || "نیازی نبوده"));
    lines.push("تحویل تلگرام: " + String(latest.deliveryStatus || "نامشخص"));
    if (latest.errorCode) lines.push("کد خطا: " + latest.errorCode);
  }
  return lines.join("\n");
}

function sectionKeyboard(rows) {
  return { inline_keyboard: [...rows, [{ text: "🏠 بازگشت به صفحه اصلی", callback_data: "menu:home" }]] };
}

function providerKeyboard(env) {
  const available = listProviders(env).filter(item => item.available && ["manus", "gemini", "groq", "openrouter"].includes(item.id));
  const buttons = available.map(item => ({ text: item.id === "manus" ? "Manus (عامل اصلی)" : item.label, callback_data: "provider:" + item.id }));
  return { inline_keyboard: [...buttons.map(button => [button]), [{ text: "بازگشت", callback_data: "menu:home" }]] };
}

async function telegramSetCommands(env, groupChatId) {
  const commands = [
    { command: "start", description: "نمایش منوی اصلی SYNORA" },
    { command: "help", description: "راهنمای استفاده از SYNORA" },
    { command: "models", description: "مشاهده عامل‌های هوش مصنوعی" },
    { command: "use", description: "مشاهده یا تغییر عامل فعال" },
    { command: "auto", description: "فعال‌کردن انتخاب خودکار عامل" },
    { command: "manus", description: "انتخاب Manus" },
    { command: "gemini", description: "انتخاب Gemini در صورت آماده‌بودن" },
    { command: "openrouter", description: "انتخاب OpenRouter در صورت آماده‌بودن" },
    { command: "archive_latest", description: "دریافت آخرین خروجی Manus در Preview" },
    { command: "archive_task", description: "آرشیو یک Task با شناسه آن" },
    { command: "archive_status", description: "دیدن فایل‌های آرشیوشده با شناسه Task" },
    { command: "archive_zip", description: "ساخت فایل ZIP از خروجی‌های یک Task" },
    { command: "status", description: "پیگیری درخواست با شناسه آن" },
    { command: "ledger", description: "نمایش مراحل و رسیدهای تحویل درخواست" },
    { command: "commands_check", description: "بررسی ثبت فرمان‌های SYNORA در همین گروه" },
    { command: "workspace", description: "فهرست یا مشاهده پروژه‌های Workspace" },
    { command: "guardian", description: "سلامت و تنظیم پایش خودکار Guardian" }
  ];
  const scopes = [
    { type: "all_group_chats" },
    { type: "default" }
  ];
  if (groupChatId && String(groupChatId).startsWith("-")) {
    scopes.unshift({ type: "chat", chat_id: String(groupChatId) });
  }
  for (const scope of scopes) {
    const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/setMyCommands", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ commands, scope }),
      signal: AbortSignal.timeout(10000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) throw new Error("telegram_commands_registration_failed_" + scope.type);
  }
  return true;
}

async function telegramGetCommands(env, scope) {
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/getMyCommands", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope }),
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) throw new Error("telegram_commands_read_failed_" + scope.type);
  return Array.isArray(result.result) ? result.result.map(item => item.command) : [];
}

async function telegramSend(env, chatId, text, replyMarkup = mainKeyboard(), entities = []) {
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId, text: String(text).slice(0, 3900), disable_web_page_preview: true,
      ...(Array.isArray(entities) && entities.length ? { entities } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {})
    }),
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    const error = new Error("telegram_delivery_failed");
    error.status = response.status;
    // A known HTTP rejection means Telegram did not accept this request.
    // Network/timeout failures remain non-retryable because the request may
    // already have been accepted before the connection failed.
    error.retryable = response.status === 429 || response.status >= 500;
    throw error;
  }
  return result.result;
}


async function deliverTelegramOnce(env, deliveryKey, send) {
  const encoded = encodeURIComponent(String(deliveryKey).slice(0, 240));
  const claim = await stateRequest(env, "/deliveries/" + encoded + "/claim", "POST", {});
  if (!claim.acquired) {
    if (claim.state === "done") return { duplicate: true, state: "done" };
    const error = new Error(claim.state === "review" ? "TELEGRAM_DELIVERY_REQUIRES_REVIEW" : "TELEGRAM_DELIVERY_ALREADY_IN_PROGRESS");
    error.code = error.message;
    throw error;
  }
  try {
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await send();
        break;
      } catch (error) {
        if (!error?.retryable || attempt === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    const message = result?.message || result;
    const document = message?.document || null;
    const receipt = {
      messageId: message?.message_id,
      chatId: message?.chat?.id,
      kind: document ? "document" : message?.text ? "text" : "other",
      fileName: document?.file_name || "",
      sizeBytes: Number(document?.file_size || result?.deliveredSizeBytes || 0),
      sha256: result?.validation?.sha256 || "",
      mimeType: result?.validation?.mimeType || ""
    };
    let receiptStored = false;
    let receiptError = null;
    for (let attempt = 0; attempt < 3 && !receiptStored; attempt++) {
      try {
        const stored = await stateRequest(env, "/deliveries/" + encoded + "/done", "POST", { receipt });
        receiptStored = stored.state === "done";
        if (!receiptStored) throw new Error("TELEGRAM_RECEIPT_NOT_CONFIRMED");
      } catch (error) {
        receiptError = error;
        // The Durable Object may have committed the receipt even if its
        // response was interrupted. Read the claim state before classifying
        // a Telegram-accepted file as uncertain or allowing any retry.
        const observed = await stateRequest(env, "/deliveries/" + encoded + "/claim", "POST", {}).catch(() => null);
        if (observed?.state === "done") {
          receiptStored = true;
          break;
        }
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
      }
    }
    if (!receiptStored) {
      const error = new Error("TELEGRAM_RECEIPT_PERSISTENCE_FAILED");
      error.code = "TELEGRAM_RECEIPT_PERSISTENCE_FAILED";
      error.cause = receiptError;
      throw error;
    }
    return { duplicate: false, result, receipt };
  } catch (error) {
    // Telegram may have accepted a request before the network timed out.
    // Keep this delivery blocked and require review instead of risking a duplicate.
    await stateRequest(env, "/deliveries/" + encoded + "/review", "POST", {
      detail: String(error?.code || error?.message || "telegram_delivery_uncertain").slice(0, 180)
    }).catch(() => {});
    throw error;
  }
}

async function telegramEdit(env, chatId, messageId, text, replyMarkup, entities = []) {
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/editMessageText", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId, message_id: messageId, text: String(text).slice(0, 3900),
      disable_web_page_preview: true,
      ...(Array.isArray(entities) && entities.length ? { entities } : {}),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {})
    }),
    signal: AbortSignal.timeout(10000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    const classification = classifyTelegramEditFailure(result);
    if (classification === "unchanged") {
      // Telegram reports an error when the requested text is identical. This is
      // an idempotent success, not a reason to create another status message.
      return { message_id: messageId, chat: { id: chatId }, unchanged: true };
    }
    const error = new Error("telegram_edit_failed");
    error.code = classification === "not_found" ? "TELEGRAM_MESSAGE_NOT_FOUND" : "TELEGRAM_EDIT_FAILED";
    error.status = response.status;
    error.retryable = response.status === 429 || response.status >= 500;
    throw error;
  }
  return result.result;
}

function withWorkflowStatus(job, text) {
  const steps = job?.plan?.execution?.workflow?.steps;
  if (!Array.isArray(steps) || !steps.length) return String(text || "");
  const icons = { planned: "⚪", running: "🔵", waiting: "🟡", completed: "🟢", blocked: "🔴", skipped: "⏭️" };
  const lines = steps.map(step => (icons[step.status] || "⚪") + " " + String(step.title || step.id));
  return String(text || "") + "\n\n🧠 مراحل اجرای SYNORA\n" + lines.join("\n");
}

async function startJobStatus(env, job, text) {
  if (!job) return null;
  const displayText = withWorkflowStatus(job, text);
  try {
    const message = await telegramSend(env, job.chatId, displayText, null);
    await stateRequest(env, "/jobs/" + job.id + "/progress", "POST", { statusMessageId: message.message_id, statusText: text });
    return message;
  } catch {
    // Progress UI is best-effort. A Telegram outage must never block dispatch.
    await stateRequest(env, "/jobs/" + job.id + "/progress", "POST", { statusText: text }).catch(() => {});
    return null;
  }
}

async function setJobStatus(env, jobId, chatId, text) {
  const found = await stateRequest(env, "/jobs/" + jobId).catch(() => null);
  const job = found?.job;
  if (!job) return null;
  const displayText = withWorkflowStatus(job, text);
  if (job.statusMessageId) {
    try {
      await telegramEdit(env, chatId || job.chatId, job.statusMessageId, displayText);
      await stateRequest(env, "/jobs/" + jobId + "/progress", "POST", { statusText: text }).catch(() => {});
      return true;
    } catch (error) {
      // Do not turn transient Telegram edit failures into duplicate status
      // messages. Replace the old message only when Telegram confirms it is gone.
      await stateRequest(env, "/jobs/" + jobId + "/progress", "POST", { statusText: text }).catch(() => {});
      if (error?.code === "TELEGRAM_MESSAGE_NOT_FOUND") {
        return await startJobStatus(env, job, text);
      }
      return null;
    }
  }
  return await startJobStatus(env, job, text);
}

async function setExecutionStep(env, jobId, id, status, detail = "") {
  const updated = await stateRequest(env, "/jobs/" + jobId + "/progress", "POST", {
    executionStep: { id, status, detail }
  });
  const job = updated?.job;
  // The final delivery has already replaced the progress message with the real
  // provider answer. Do not overwrite that answer with the stale status text.
  if (job && !(id === "deliver" && status === "completed")) {
    await setJobStatus(env, jobId, job.chatId, job.statusText || "🧠 SYNORA در حال مدیریت اجرای درخواست است...");
  }
  return updated;
}

async function updateCoordinatorTask(env, jobId, taskId, status, detail = "", output = undefined) {
  return stateRequest(env, "/jobs/" + jobId + "/coordinator", "POST", {
    taskId, status, detail, ...(output !== undefined ? { output } : {})
  });
}

async function deliverTelegramTextOnce(env, chatId, deliveryKey, value, statusMessageId = null, jobId = "") {
  const text = String(value || "");
  const max = 3400;
  const chunks = [];
  let remaining = text;
  while (remaining.length > max) {
    let splitAt = remaining.lastIndexOf("\n", max);
    if (splitAt < max * 0.55) splitAt = remaining.lastIndexOf(" ", max);
    if (splitAt < max * 0.55) splitAt = max;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).replace(/^\n|^\s+/, "");
  }
  if (remaining || !chunks.length) chunks.push(remaining);
  for (let index = 0; index < chunks.length; index++) {
    const partText = (chunks.length > 1 ? "بخش " + (index + 1) + " از " + chunks.length + "\n" : "") + chunks[index];
    const id = String(jobId || "").trim();
    const idOffset = index === chunks.length - 1 && /^[0-9a-f-]{36}$/i.test(id)
      ? partText.lastIndexOf(id) : -1;
    const trackingUrl = /^[0-9a-f-]{36}$/i.test(id)
      ? "https://t.me/SYNORA_Hub_AI_Bot?start=ledger_" + id : "";
    const entities = idOffset >= 0 ? [{
      type: "text_link",
      offset: idOffset,
      length: id.length,
      url: trackingUrl
    }] : [];
    // Restore the dedicated tracking button beneath the final response chunk.
    // The deep link opens the private, owner-scoped evidence ledger.
    const replyMarkup = index === chunks.length - 1 && trackingUrl ? {
      inline_keyboard: [[{ text: "📌 شناسه پیگیری و گزارش", url: trackingUrl }]]
    } : null;
    await deliverTelegramOnce(env, deliveryKey + ":part:" + index, () => {
      if (index === 0 && statusMessageId) return telegramEdit(env, chatId, statusMessageId, partText, replyMarkup, entities);
      return telegramSend(env, chatId, partText, replyMarkup, entities);
    });
  }
  return { deliveredParts: chunks.length, editedStatusMessage: Boolean(statusMessageId) };
}

function appendRequestReference(value, jobId) {
  const text = String(value || "");
  const id = String(jobId || "").trim();
  if (!id || text.includes("شناسه پیگیری: " + id)) return text;
  return text + "\n\n📌 شناسه پیگیری: " + id;
}

async function deliverJobTextOnce(env, jobId, chatId, deliveryKey, value) {
  const found = await stateRequest(env, "/jobs/" + jobId).catch(() => null);
  const job = found?.job;
  const finalText = appendRequestReference(withWorkflowStatus(job, value), job?.id || jobId);
  return deliverTelegramTextOnce(env, chatId || job?.chatId, deliveryKey, finalText, job?.statusMessageId || null, job?.id || jobId);
}

async function telegramSendLongText(env, chatId, value, prefix = "") {
  const text = String(value || "");
  const max = 3400;
  const chunks = [];
  let remaining = text;
  while (remaining.length > max) {
    let splitAt = remaining.lastIndexOf("\n", max);
    if (splitAt < max * 0.55) splitAt = remaining.lastIndexOf(" ", max);
    if (splitAt < max * 0.55) splitAt = max;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).replace(/^\n|^\s+/, "");
  }
  if (remaining) chunks.push(remaining);
  for (let i = 0; i < chunks.length; i++) {
    const label = chunks.length > 1 ? prefix + "بخش " + (i + 1) + " از " + chunks.length + "\n" : prefix;
    await telegramSend(env, chatId, label + chunks[i], null);
  }
}

function safeTelegramFilename(value) {
  const name = String(value || "manus-output.bin").normalize("NFKC")
    .replace(/[\\/]/g, "-").replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 120);
  return name && name !== "." && name !== ".." ? name : "manus-output.bin";
}

async function telegramSendManusDocument(env, chatId, attachment) {
  let bytes;
  let contentType = String(attachment?.mime_type || "application/octet-stream");
  if (/^[0-9a-f]{40}$/i.test(String(attachment?.githubBlobSha || ""))) {
    const token = String(env.GITHUB_ACTIONS_TOKEN || "").trim();
    if (!token) throw new Error("GITHUB_ARTIFACT_TOKEN_NOT_CONFIGURED");
    const response = await fetch("https://api.github.com/repos/saeidsalimibh38-prog/SYNORA/git/blobs/" + attachment.githubBlobSha, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: "Bearer " + token,
        "user-agent": "SYNORA-Telegram-Artifact-Relay",
        "x-github-api-version": "2022-11-28"
      },
      signal: AbortSignal.timeout(20000)
    });
    const blob = await response.json().catch(() => ({}));
    if (!response.ok || blob.encoding !== "base64" || typeof blob.content !== "string") {
      throw new Error("GITHUB_ARCHIVED_ARTIFACT_DOWNLOAD_FAILED");
    }
    const binary = atob(blob.content.replace(/\\s/g, ""));
    bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const header = new TextEncoder().encode("blob " + bytes.length + "\0");
    const payload = new Uint8Array(header.length + bytes.length);
    payload.set(header); payload.set(bytes, header.length);
    const digest = await crypto.subtle.digest("SHA-1", payload);
    const actualSha = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    if (actualSha !== String(attachment.githubBlobSha).toLowerCase()) {
      throw new Error("GITHUB_ARCHIVED_ARTIFACT_INTEGRITY_FAILED");
    }
  } else {
    const source = safeHttpsUrl(attachment?.raw_url) || safeHttpsUrl(attachment?.url);
    if (!source) throw new Error("manus_attachment_url_invalid");
    const download = await fetch(source, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(25000) });
    const finalUrl = new URL(download.url || source);
    if (!download.ok || finalUrl.protocol !== "https:") throw new Error("manus_attachment_download_failed");
    const declared = Number(download.headers.get("content-length") || attachment?.size_bytes || 0);
    if (declared > 15 * 1024 * 1024) throw new Error("manus_attachment_too_large");
    bytes = new Uint8Array(await download.arrayBuffer());
    contentType = download.headers.get("content-type") || contentType;
  }
  if (!bytes?.byteLength || bytes.byteLength > 15 * 1024 * 1024) throw new Error("manus_attachment_size_invalid");
  if (Number(attachment?.size_bytes || 0) > 0 && Number(attachment.size_bytes) !== bytes.byteLength) {
    throw new Error("TELEGRAM_ARTIFACT_SIZE_MISMATCH");
  }
  const filename = safeTelegramFilename(attachment.file_name || attachment.filename);
  const validation = await validateArtifact({
    fileName: filename,
    mimeType: contentType,
    bytes
  });
  if (!validation.ok) throw new Error("MANUS_ARTIFACT_VALIDATION_FAILED_" + validation.error);
  const form = new FormData();
  form.set("chat_id", String(chatId));
  form.set("document", new File([bytes], filename, { type: contentType.split(";")[0] || "application/octet-stream" }));
  form.set("caption", "فایل خروجی SYNORA");
  const response = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/sendDocument", {
    method: "POST", body: form, signal: AbortSignal.timeout(30000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    const error = new Error("telegram_document_delivery_failed");
    error.status = response.status;
    error.retryable = response.status === 429 || response.status >= 500;
    throw error;
  }
  const deliveredSize = Number(result.result?.document?.file_size || 0);
  if (deliveredSize && deliveredSize !== bytes.byteLength) throw new Error("TELEGRAM_ARTIFACT_SIZE_MISMATCH");
  return { message: result.result, validation, deliveredSizeBytes: deliveredSize || bytes.byteLength };
}

function cleanRequestText(text) {
  return String(text || "").replace(/^@\w+\s+/, "").replace(/^\/(?:ask|start|help|status|ledger)(?:@\w+)?\s*/i, "").trim();
}

async function stateRequest(env, path, method = "GET", body) {
  const stub = env.HUB_STATE.get(env.HUB_STATE.idFromName("private-owner-hub-v1"));
  const response = await stub.fetch("https://hub-state" + path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) {
    const error = new Error(String(data.error || "hub_state_request_failed"));
    error.code = String(data.error || "hub_state_request_failed");
    error.status = response.status;
    throw error;
  }
  return data;
}


async function persistManusWorkspaceArtifacts(env, job, taskId, attachments) {
  if (!job?.projectId || !Array.isArray(attachments) || !attachments.length) return null;
  const query = "?chatId=" + encodeURIComponent(job.chatId) + "&ownerId=" + encodeURIComponent(job.ownerId);
  const result = await stateRequest(env, "/projects/" + encodeURIComponent(job.projectId) + query);
  const project = result.project;
  if (!project || String(project.chatId) !== String(job.chatId) || String(project.ownerId) !== String(job.ownerId)) {
    throw new Error("WORKSPACE_PROJECT_SCOPE_MISMATCH");
  }
  const saved = await writeManusProjectArtifacts(env, { project, taskId, attachments });
  if (saved?.written) {
    await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/touch", "POST", {
      chatId: job.chatId, ownerId: job.ownerId,
      workspaceProjectId: saved.project_id, workspaceLastTaskId: taskId
    });
  }
  return saved;
}

async function uploadTelegramDocumentToManus(env, document) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const fileId = String(document?.file_id || "");
  const filename = safeTelegramFilename(document?.file_name || "telegram-attachment.bin");
  const declaredSize = Number(document?.file_size || 0);
  if (!fileId) throw new Error("TELEGRAM_FILE_ID_MISSING");
  if (declaredSize > 15 * 1024 * 1024) throw new Error("TELEGRAM_ATTACHMENT_TOO_LARGE");
  if (/\.(?:exe|sh|bat|cmd|com|dmg|msi|apk)$/i.test(filename)) throw new Error("TELEGRAM_ATTACHMENT_TYPE_BLOCKED");
  const infoResponse = await fetch("https://api.telegram.org/bot" + token + "/getFile?file_id=" + encodeURIComponent(fileId), { signal: AbortSignal.timeout(12000) });
  const info = await infoResponse.json().catch(() => ({}));
  const filePath = String(info.result?.file_path || "");
  if (!infoResponse.ok || info.ok !== true || !filePath || filePath.startsWith("/") || filePath.includes("..")) throw new Error("TELEGRAM_FILE_LOOKUP_FAILED");
  const download = await fetch("https://api.telegram.org/file/bot" + token + "/" + filePath, { signal: AbortSignal.timeout(25000) });
  if (!download.ok) throw new Error("TELEGRAM_FILE_DOWNLOAD_FAILED");
  const bytes = new Uint8Array(await download.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > 15 * 1024 * 1024 || (declaredSize && bytes.byteLength !== declaredSize)) throw new Error("TELEGRAM_ATTACHMENT_SIZE_INVALID");
  const validation = await validateArtifact({ fileName: filename, mimeType: document.mime_type || "application/octet-stream", bytes });
  if (!validation.ok) throw new Error("TELEGRAM_ATTACHMENT_VALIDATION_FAILED_" + validation.error);
  const initResponse = await fetch("https://api.manus.ai/v2/file.upload", {
    method: "POST", headers: { "x-manus-api-key": env.MANUS_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ filename }), signal: AbortSignal.timeout(15000)
  });
  const init = await initResponse.json().catch(() => ({}));
  const uploadUrl = String(init.upload_url || "");
  if (!initResponse.ok || init.ok !== true || !init.file?.id || !uploadUrl.startsWith("https://")) throw new Error("MANUS_FILE_UPLOAD_INIT_FAILED_" + String(init.error?.code || initResponse.status || "unknown").slice(0, 80));
  const put = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": document.mime_type || "application/octet-stream" }, body: bytes, signal: AbortSignal.timeout(30000) });
  if (!put.ok) throw new Error("MANUS_FILE_BYTES_UPLOAD_FAILED_" + put.status);
  const detailResponse = await fetch("https://api.manus.ai/v2/file.detail?file_id=" + encodeURIComponent(init.file.id), {
    headers: { "x-manus-api-key": env.MANUS_API_KEY }, signal: AbortSignal.timeout(12000)
  });
  const detail = await detailResponse.json().catch(() => ({}));
  if (!detailResponse.ok || detail.ok !== true || detail.file?.status !== "uploaded") throw new Error("MANUS_FILE_NOT_READY_" + String(detail.file?.status || detail.error?.code || "unknown").slice(0, 80));
  return { fileId: init.file.id, filename, sizeBytes: bytes.byteLength, validation };
}

function buildAttachmentTaskPrompt(text, filename) {
  const request = String(text || "").trim();
  const safeName = safeTelegramFilename(filename || "attachment");
  return [
    request,
    "",
    "راهنمای تحویل فایل برای SYNORA:",
    "- فایل پیوست‌شده با نام «" + safeName + "» ورودی اصلی این درخواست است؛ محتوای آن را واقعاً باز کن و بر اساس دستور کاربر عمل کن.",
    "- اگر کاربر اصلاح، ویرایش، تبدیل، تکمیل یا ساخت نسخه جدید خواسته است، نسخه نهایی را به‌صورت یک فایل واقعی و قابل دانلود تولید کن و آن را به‌عنوان پیوست خروجی همین Task ضمیمه کن؛ صرفاً توضیح متنی یا لینک داخلی کافی نیست.",
    "- فایل اصلی را حفظ کن و خروجی اصلاح‌شده را با نامی روشن و پسوند متناسب با قالب واقعی فایل جداگانه ارائه بده.",
    "- اگر درخواست فقط بررسی یا گزارش است و تغییر فایل نخواسته، فایل جدید نساز؛ گزارش را متنی ارائه کن.",
    "- در پایان، نام و قالب هر فایل خروجی را اعلام کن و مطمئن شو پیوست خروجی در نتیجه Task موجود است."
  ].join("\n");
}

async function submitToManus(job, env, project, attachmentDocument = null, executionBrief = "", claimAlreadyAcquired = false) {
  const claim = claimAlreadyAcquired ? { acquired: true } : await stateRequest(env, "/jobs/" + job.id + "/claim", "POST", {});
  if (!claim.acquired) return claim.job;
  try {
    const uploaded = attachmentDocument ? await uploadTelegramDocumentToManus(env, attachmentDocument) : null;
    let workspaceProject = null;
    if (project?.workspaceProjectId) {
      workspaceProject = await createWorkspaceGateway(env).getProject(project.workspaceProjectId);
      if (workspaceProject.project_id !== project.workspaceProjectId
        || workspaceProject.repository !== "saeidsalimibh38-prog/SYNORA"
        || workspaceProject.branch !== "synora-workspace"
        || workspaceProject.path !== "experiments/" + project.workspaceProjectId + "/") {
        throw new Error("WORKSPACE_PROJECT_IDENTITY_MISMATCH");
      }
    }
    const projectPrompt = buildManusProjectPrompt(job.text, job.plan || {}, workspaceProject, project);
    const coordinatedPrompt = executionBrief ? projectPrompt + "\n\nSYNORA MULTI-AGENT REVIEW RESULTS:\n" + executionBrief : projectPrompt;
    const taskText = uploaded ? buildAttachmentTaskPrompt(coordinatedPrompt, uploaded.filename) : coordinatedPrompt;
    if (project && !project.workspaceProjectId) {
      const thread = await appendTelegramProjectIssueUpdate(env, {
        project, job, chatId: job.chatId, ownerId: job.ownerId, text: job.text
      });
      Object.assign(project, thread);
      await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/touch", "POST", {
        chatId: job.chatId, ownerId: job.ownerId, githubIssueNumber: thread.githubIssueNumber,
        githubIssueUrl: thread.githubIssueUrl, name: project.name
      });
    }
    if (project?.taskId) {
      await sendManusTaskMessage(env, project.taskId, taskText, uploaded?.fileId || null);
      const saved = await stateRequest(env, "/jobs/" + job.id + "/followup", "POST", { projectId: project.id });
      return saved.job;
    }
    const created = await createAgentGateway(env).createTask("manus", {
      text: taskText,
      title: job.text.replace(/\s+/g, " ").slice(0, 100) || "SYNORA task",
      fileId: uploaded?.fileId || null
    });
    if (!created.task_id) throw new Error("MANUS_TASK_ID_MISSING");
    const saved = await stateRequest(env, "/jobs/" + job.id + "/dispatch", "POST", {
      taskId: created.task_id, taskUrl: created.task_url, projectId: project?.id || null, projectName: job.text
    });
    return saved.job;
  } catch (error) {
    await stateRequest(env, "/jobs/" + job.id + "/failure", "POST", {
      errorCode: error.code || "MANUS_SUBMISSION_FAILED"
    }).catch(() => {});
    throw error;
  }
}


async function submitToGitHubInbox(job, message, env) {
  const claim = await stateRequest(env, "/jobs/" + job.id + "/claim", "POST", {});
  if (!claim.acquired) return claim.job;
  try {
    const issue = await createTelegramInboxIssue(env, {
      job, chatId: message.chat.id, ownerId: message.from.id, text: job.text
    });
    const saved = await stateRequest(env, "/jobs/" + job.id + "/bridge", "POST", {
      issueNumber: issue.number, issueUrl: issue.url
    });
    return saved.job;
  } catch (error) {
    await stateRequest(env, "/jobs/" + job.id + "/failure", "POST", {
      errorCode: error.code || "GITHUB_BRIDGE_FAILED"
    }).catch(() => {});
    throw error;
  }
}

async function reportLedger(message, env, expectedFilename = "", sourceChatId = message.chat.id) {
  const jobId = cleanRequestText(message.text);
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
    await telegramSend(env, message.chat.id, "برای نمایش گزارش یکپارچه، شناسه درخواست را بعد از دستور /ledger بفرست.");
    return;
  }
  const query = "?chatId=" + encodeURIComponent(String(sourceChatId))
    + "&ownerId=" + encodeURIComponent(String(message.from.id))
    + (expectedFilename ? "&filename=" + encodeURIComponent(expectedFilename) : "");
  let result;
  try {
    result = await stateRequest(env, "/jobs/" + jobId + "/ledger" + query);
  } catch (error) {
    if (error?.code === "artifact_request_mismatch" || error?.status === 409) {
      await telegramSend(env, message.chat.id, "گزارش نمایش داده نشد: نام فایل در درخواست اصلی این Task با فایل مورد جست‌وجو مطابقت ندارد.");
      return;
    }
    throw error;
  }
  const ledger = result.ledger;
  const stateLabels = {
    received: "دریافت‌شده", dispatching: "در حال ارجاع", running: "در حال اجرا",
    verifying: "در حال کنترل کیفیت و تحویل", waiting_review: "در انتظار بررسی", completed: "تکمیل‌شده",
    completed_with_warnings: "تکمیل‌شده با هشدار", completed_with_errors: "تکمیل‌شده با خطا",
    error: "ناموفق", cancelled: "لغوشده"
  };
  const lines = [
    "گزارش یکپارچه SYNORA",
    "شناسه: " + ledger.jobId,
    "وضعیت: " + (stateLabels[ledger.state] || ledger.state || "نامشخص"),
    "عامل: " + (ledger.provider || "نامشخص"),
    ledger.taskId ? "Task: " + ledger.taskId : "",
    ledger.requestedFilename ? "فیلتر نام فایل: " + ledger.requestedFilename : "",
    "درخواست اصلی: " + String(ledger.originalRequest || "در سوابق این Task ثبت نشده است.").slice(0, 1200)
  ];
  const steps = ledger.workflow?.steps || [];
  if (steps.length) {
    lines.push("", "مراحل اجرا:");
    for (const step of steps) {
      const labels = { planned: "در انتظار", running: "در حال اجرا", waiting: "منتظر پاسخ", completed: "انجام‌شده", blocked: "مسدود", skipped: "ردشده" };
      lines.push((step.order || "") + ". " + String(step.id || "مرحله") + " — " + (labels[step.status] || step.status || "نامشخص")
        + (step.detail ? " · " + String(step.detail).slice(0, 260) : ""));
    }
  }
  if (ledger.verification) {
    const verification = ledger.verification;
    const qualityLabels = {
      passed: "قبول‌شده بر اساس شواهد ثبت‌شده",
      warning: "تکمیل‌شده با هشدار",
      failed: "ناموفق",
      reviewed: "بازبینی مستقل انجام شد؛ صحت قطعی اثبات نشده",
      unverified: "تأییدنشده؛ داوری مستقل انجام نشده"
    };
    lines.push("", "کنترل کیفیت: " + (qualityLabels[verification.status] || String(verification.status || "ثبت‌شده")));
    if (verification.kind) lines.push("نوع بررسی: " + String(verification.kind));
    if (verification.verificationLevel) lines.push("سطح بررسی: " + String(verification.verificationLevel));
    if (verification.artifactReview) {
      const review = verification.artifactReview;
      lines.push("بازبینی محتوایی: " + String(review.status || "ثبت‌نشده")
        + (review.decision ? " · تصمیم: " + review.decision : ""));
      if (review.provider) lines.push("بازبین: " + review.provider + (review.model ? " · " + review.model : ""));
      if (review.summary) lines.push("خلاصه بازبینی: " + String(review.summary).slice(0, 700));
      for (const finding of (review.findings || []).slice(0, 5)) {
        lines.push("یافته " + String(finding.severity || "") + " — " + String(finding.file || "فایل")
          + ": " + String(finding.issue || "").slice(0, 220));
        if (finding.requiredChange) lines.push("  اصلاح لازم: " + String(finding.requiredChange).slice(0, 220));
      }
    }
    if (Array.isArray(verification.artifactEvidence) && verification.artifactEvidence.length) {
      lines.push("", "شواهد فایل‌ها:");
      for (const evidence of verification.artifactEvidence.slice(0, 8)) {
        lines.push("• " + String(evidence.fileName || "output") + " — "
          + String(evidence.verificationLevel || "unknown")
          + " · قابل‌خواندن: " + (evidence.contentReviewable ? "بله" : "خیر")
          + " · حجم: " + Number(evidence.sizeBytes || 0) + " بایت");
        if (evidence.sha256) lines.push("  SHA-256: " + evidence.sha256);
        if (evidence.contentReviewReason) lines.push("  علت محدودیت بررسی محتوا: " + evidence.contentReviewReason);
        const failed = Object.entries(evidence.checks || {}).filter(([, ok]) => ok === false).map(([name]) => name);
        if (failed.length) lines.push("  کنترل‌های ناموفق: " + failed.join(", "));
      }
    }
    if (verification.independentReview) {
      const review = verification.independentReview;
      lines.push("داوری مستقل: " + (review.status === "completed" ? "انجام‌شده" : "انجام‌نشده"));
      if (review.provider) lines.push("عامل بررسی‌کننده: " + review.provider + (review.model ? " · " + review.model : ""));
      if (review.detail) lines.push("جزئیات داوری: " + String(review.detail).slice(0, 300));
      if (review.output) lines.push("گزارش عامل بررسی‌کننده:\\n" + String(review.output).slice(0, 1800));
    }
    if (Number.isFinite(Number(verification.validatedArtifacts))) {
      lines.push("فایل‌های تأییدشده: " + Number(verification.validatedArtifacts));
    }
    if (Number.isFinite(Number(verification.receivedArtifacts))) {
      lines.push("فایل‌های دریافت‌شده: " + Number(verification.receivedArtifacts));
    }
    if (verification.archiveVerified !== undefined) {
      lines.push("صحت آرشیو: " + (verification.archiveVerified ? "تأییدشده" : "تأییدنشده"));
    }
    if (Array.isArray(verification.warnings) && verification.warnings.length) {
      lines.push("هشدارها: " + verification.warnings.slice(0, 5).join(" | "));
    }
  } else {
    lines.push("", "کنترل کیفیت نهایی: گزارشی در این Task ثبت نشده است.");
  }
  if (ledger.preDeliveryQuality) {
    const initial = ledger.preDeliveryQuality;
    lines.push("", "کنترل کیفیت پیش از اصلاح: " + String(initial.status || "ثبت‌شده"));
    if (Array.isArray(initial.warnings) && initial.warnings.length) {
      lines.push("ایرادهای شناسایی‌شده: " + initial.warnings.slice(0, 5).join(" | "));
    }
    if (initial.checks && typeof initial.checks === "object") {
      const failedChecks = Object.entries(initial.checks).filter(([, passed]) => passed === false).map(([name]) => name);
      if (failedChecks.length) lines.push("موارد ناموفق: " + failedChecks.slice(0, 8).join(", "));
    }
  }
  const correction = ledger.selfCorrection;
  lines.push("", "اصلاح خودکار:");
  if (correction) {
    lines.push("تلاش‌ها: " + Number(correction.attempts || 0) + " از " + MAX_SELF_CORRECTION_ATTEMPTS);
    const correctionLabels = {
      idle: "هنوز درخواست نشده", sending: "در حال ارسال به Manus",
      requested: "درخواست اصلاح به Manus ارسال شد", resolved: "اصلاح موفق و کنترل کیفیت مجدد تأیید شد", review: "نیازمند بررسی دستی"
    };
    lines.push("وضعیت: " + (correctionLabels[correction.status] || correction.status || "نامشخص"));
    if (correction.detail) lines.push("جزئیات: " + String(correction.detail).slice(0, 350));
    if (Array.isArray(correction.history) && correction.history.length) {
      lines.push("تاریخچه قابل‌ردیابی تلاش‌ها:");
      for (const item of correction.history.slice(-6)) {
        const at = Number(item.at || item.sentAt || item.reviewedAt || item.resolvedAt || 0);
        const when = at ? new Date(at).toISOString() : "زمان ثبت نشده";
        lines.push("• تلاش " + Number(item.attempt || 0) + ": " + String(item.status || "نامشخص") + " — " + when);
        if (item.detail) lines.push("  " + String(item.detail).slice(0, 240));
        if (item.quality?.warnings?.length) lines.push("  ایرادهای مبنا: " + item.quality.warnings.slice(0, 3).join(" | "));
      }
    }
  } else {
    lines.push("هیچ سابقهٔ درخواست اصلاحی در این Task ثبت نشده است.");
  }
  if (ledger.coordinator?.tasks?.length) {
    lines.push("", "وضعیت عامل‌های هماهنگ‌شده:");
    for (const task of ledger.coordinator.tasks.slice(0, 8)) {
      lines.push("• " + String(task.id || "مرحله") + ": " + String(task.status || "نامشخص")
        + (task.executor ? " · عامل: " + String(task.executor) : "")
        + (task.detail ? " · " + String(task.detail).slice(0, 240) : ""));
      if (task.output) lines.push("  خروجی ثبت‌شده: " + String(task.output).slice(0, 1000));
    }
  }
  const deliveries = ledger.deliveries || [];
  if (ledger.requestedFilename) {
    const exactArtifactReceipts = deliveries.filter(item =>
      item.state === "done"
      && String(item.receipt?.fileName || "").toLowerCase() === String(ledger.requestedFilename).toLowerCase()
    );
    lines.push("", "تطبیق فایل با رسید تحویل: " + (exactArtifactReceipts.length
      ? "تأیید شد (" + exactArtifactReceipts.length + " رسید دقیق)"
      : "تأیید نشد؛ رسیدی با همین نام دقیق در این Task وجود ندارد."));
  }
  lines.push("", "رسیدهای تحویل: " + deliveries.length);
  for (const item of deliveries.slice(-8)) {
    const receipt = item.receipt || {};
    const label = receipt.fileName || (receipt.kind === "text" ? "پیام متنی" : item.id);
    lines.push("• " + label + " — " + (item.state === "done" ? "تحویل‌شده" : item.state === "review" ? "نیازمند بررسی" : item.state));
    if (receipt.messageId) lines.push("  شناسه پیام تلگرام: " + receipt.messageId);
  }
  if (!deliveries.length) lines.push("هنوز رسید تحویل ثبت نشده است.");
  await telegramSendLongText(env, message.chat.id, lines.filter(Boolean).join("\n"));
}

async function reportLatestLedger(message, env) {
  // Natural-language lookup messages may quote an older Ledger report.
  // Never treat an arbitrary UUID inside that text as the target job ID:
  // the state query below is owner-scoped and, when present, filename-scoped.
  // Explicit /ledger <uuid> requests are handled by the dedicated command route.
  const requestedFilename = extractLedgerFilename(message.text);
  const query = "?chatId=" + encodeURIComponent(String(message.chat.id))
    + "&ownerId=" + encodeURIComponent(String(message.from.id))
    + (requestedFilename ? "&filename=" + encodeURIComponent(requestedFilename) : "");
  const result = await stateRequest(env, "/jobs" + query);
  // /jobs already applies exact filename matching against original intake text
  // OR durable delivery receipts. Do not re-filter by job.text here, because
  // valid receipt matches often have generic intake text.
  const job = selectLedgerJob(result.jobs || [], message.text, { filenameAlreadyFiltered: Boolean(requestedFilename) });
  if (!job) {
    await telegramSend(env, message.chat.id, "درخواست ثبت‌شده‌ای برای این موضوع پیدا نکردم. اگر شناسه پیگیری را داری، /ledger شناسه را بفرست.");
    return;
  }
  await reportLedger({ ...message, text: "/ledger " + job.id }, env, requestedFilename);
}

async function reportStatus(message, env) {
  const jobId = cleanRequestText(message.text);
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
    await telegramSend(env, message.chat.id, "برای دریافت پاسخ، شناسه پیگیری را بعد از دستور /status بفرست.");
    return;
  }
  const { job } = await stateRequest(env, "/jobs/" + jobId);
  if (String(job.chatId) !== String(message.chat.id) || String(job.ownerId) !== String(message.from.id)) {
    await telegramSend(env, message.chat.id, "درخواستی با این شناسه پیدا نشد.");
    return;
  }
  if (job.resultMessage && ["completed", "completed_with_warnings", "completed_with_errors"].includes(job.state)) {
    const attribution = formatProviderAttribution(job.provider || "unknown", job.model);
    await telegramSendLongText(env, message.chat.id, appendRequestReference(String(job.resultMessage) + "\n\n" + attribution, job.id));
    return;
  }
  if (job.githubIssueUrl) {
    await telegramSend(env, message.chat.id, "درخواستت ثبت شد و برای بررسی ارسال شد.");
    return;
  }
  if (!job.taskId) {
    await telegramSend(env, message.chat.id, "درخواستت هنوز در حال پردازش است.");
    return;
  }
  const [detail, events] = await Promise.all([
    getManusTaskDetail(env, job.taskId),
    getManusTaskMessages(env, job.taskId, { order: "desc", limit: 20 })
  ]);
  const task = detail.task || {};
  const assistantMessages = (events.messages || []).filter(item => item.type === "assistant_message");
  const latest = assistantMessages.find(item => item.assistant_message?.delivery_kind === "result")
    || assistantMessages.find(item => String(item.assistant_message?.content || item.content || item.message?.content || "").trim());
  const latestText = latest?.assistant_message?.content || latest?.content || latest?.message?.content || "";
  const statusText = ({ running: "در حال اجرا", waiting: "منتظر پاسخ یا تأیید", stopped: "متوقف‌شده / نتیجه آماده بررسی", error: "خطا" })[task.status] || task.status || job.state || "نامشخص";
  const output = latestText || job.resultMessage || (task.status === "running" ? "درخواستت هنوز در حال انجام است." : "هنوز پاسخ متنی جدیدی دریافت نشده است.");
  const attribution = formatProviderAttribution(job.provider || "manus", job.model);
  await telegramSend(env, message.chat.id, appendRequestReference(String(output).slice(0, 3200) + "\n\n" + attribution, job.id));
}

async function getSelectedProvider(env) {
  const setting = await stateRequest(env, "/settings/provider");
  return setting.mode === "manual" ? (setting.provider || "auto") : "auto";
}

async function submitToTextProvider(job, provider, env, fallbackProvider = null, onProgress = async () => {}, history = [], modelOverride = null, projectId = null, promptOverride = null) {
  const claim = await stateRequest(env, "/jobs/" + job.id + "/claim", "POST", {});
  if (!claim.acquired) return claim.job;
  const candidates = [...new Set([provider, fallbackProvider].filter(Boolean))];
  let lastError = null;
  for (const candidate of candidates) {
    try {
      await onProgress("⏳ " + candidate + " در حال پاسخ‌گویی است...").catch(() => {});
      const result = await createAgentGateway(env).generateText(candidate, promptOverride || job.text, history, modelOverride);
      const saved = await stateRequest(env, "/jobs/" + job.id + "/completion", "POST", {
        eventId: "provider:" + job.id, message: result.text, provider: result.provider, model: result.model, attachments: [],
        projectId
      });
      return { ...saved.job, provider: result.provider, model: result.model };
    } catch (error) {
      lastError = error;
      await onProgress("⚠️ " + candidate + " پاسخ نداد؛ علت: " + String(error.code || error.message || "خطای نامشخص").slice(0, 180)).catch(() => {});
    }
  }
  await stateRequest(env, "/jobs/" + job.id + "/failure", "POST", {
    errorCode: lastError?.code || provider.toUpperCase() + "_REQUEST_FAILED"
  }).catch(() => {});
  throw lastError || new Error("TEXT_PROVIDER_REQUEST_FAILED");
}

async function acceptRequest(message, update, env, statusRef = {}, attachmentDocument = null, workerOrigin = "") {
  const parsed = parseBridgePrefix(cleanRequestText(message.text));
  const providerRequest = parseProviderPrefix(parsed.text);
  const requestedProvider = providerRequest.provider;
  const text = providerRequest.text;
  if (!text) {
    await telegramSend(env, message.chat.id, "درخواستت را به‌صورت متن بفرست.");
    return { accepted: false, reason: "empty_request" };
  }
  if (text.length > 12000) {
    await telegramSend(env, message.chat.id, "متن درخواست بیش از حد طولانی است. لطفاً آن را کوتاه‌تر یا به چند بخش تقسیم کن.");
    return { accepted: false, reason: "request_too_long" };
  }
  const selectedProvider = await getSelectedProvider(env);
  const configuredProviders = listProviders(env);
  if (requestedProvider && !configuredProviders.some(item => item.id === requestedProvider && item.available)) {
    await telegramSend(env, message.chat.id,
      "مدل درخواستی («" + requestedProvider + "») در حال حاضر آماده نیست؛ درخواست به مدل دیگری منتقل نشد. برای بررسی وضعیت، /models را بفرست.");
    return { accepted: false, reason: "requested_provider_unavailable", provider: requestedProvider };
  }
  const query = "?chatId=" + encodeURIComponent(message.chat.id) + "&ownerId=" + encodeURIComponent(message.from.id);
  const [activeBeforeRoute, projectsBeforeRoute] = await Promise.all([
    stateRequest(env, "/projects/active" + query),
    stateRequest(env, "/projects" + query)
  ]);
  let projectResolution = resolveProjectForRequest({ text, projects: projectsBeforeRoute.projects || [], activeProject: activeBeforeRoute.project || null });
  let replyParentJob = null;
  // A reply to SYNORA's tracked progress message is an explicit continuation signal.
  // Resolve only within the same owner and chat; unrelated replies remain ordinary requests.
  const repliedMessageId = Number(message.reply_to_message?.message_id || 0);
  if (repliedMessageId > 0) {
    const linked = await stateRequest(env, "/jobs/by-message?chatId=" + encodeURIComponent(message.chat.id)
      + "&ownerId=" + encodeURIComponent(message.from.id) + "&messageId=" + encodeURIComponent(repliedMessageId)).catch(() => null);
    const parentJob = linked?.job || null;
    if (parentJob) {
      replyParentJob = parentJob;
      // Text-provider jobs are linked to their conversation through project.lastJobId;
      // unlike Manus jobs, they do not receive projectId during task dispatch.
      let linkedProject = (projectsBeforeRoute.projects || []).find(item =>
        (parentJob.projectId && item.id === parentJob.projectId)
        || (parentJob.taskId && item.taskId === parentJob.taskId)
        || (item.lastJobId && item.lastJobId === parentJob.id)) || null;
      if (!linkedProject && parentJob.projectId) {
        const fetched = await stateRequest(env, "/projects/" + encodeURIComponent(parentJob.projectId)
          + "?chatId=" + encodeURIComponent(message.chat.id) + "&ownerId=" + encodeURIComponent(message.from.id)).catch(() => null);
        linkedProject = fetched?.project || null;
      }
      if (linkedProject) {
        projectResolution = { project: { ...linkedProject, continuationArmed: true }, reason: "reply_to_tracked_project_message" };
      }
    }
  }
  const routedProject = projectResolution.project || null;
  if (routedProject?.lifecycleStatus === "paused") {
    await telegramSend(env, message.chat.id, "این پروژه در SYNORA متوقف است. از بخش مدیریت پروژه، «ازسرگیری» را بزن یا یک پروژه جدید انتخاب کن. Task خارجی در Manus تغییری نکرده است.");
    return { accepted: false, reason: "project_paused" };
  }
  const armedContinuation = Boolean(routedProject?.continuationArmed === true);
  const basePlan = planCoreRequest({ text, explicitBridge: parsed.explicit, selectedProvider, providers: configuredProviders, context: { channel: "telegram" } });
  let plan = attachmentDocument ? { ...basePlan, route: "manus", provider: "manus", intent: "document.analyze", reason: "telegram_reply_attachment" } : basePlan;
  if (requestedProvider && !attachmentDocument && !parsed.explicit) {
    plan = requestedProvider === "manus"
      ? { ...basePlan, route: "manus", provider: "manus", reason: "explicit_telegram_provider_prefix" }
      : { ...basePlan, route: requestedProvider, provider: requestedProvider, reason: "explicit_telegram_provider_prefix" };
  }
  if (armedContinuation && !parsed.explicit && !requestedProvider && !attachmentDocument) {
    const pinnedProvider = routedProject.provider || (routedProject.taskId ? "manus" : null);
    if (routedProject.workspaceProjectId && !routedProject.taskId) {
      plan = { ...basePlan, route: "manus", provider: "manus", intent: "project.build", reason: "workspace_project_selected", expectedOutputs: ["source_project"] };
    } else if (pinnedProvider === "manus" && routedProject.taskId) plan = { ...basePlan, route: "manus", provider: "manus", intent: "project.continue", reason: "project_provider_pinned" };
    else if (["gemini", "groq", "openrouter"].includes(pinnedProvider) && listProviders(env).some(item => item.id === pinnedProvider && item.available)) plan = { ...basePlan, route: pinnedProvider, provider: pinnedProvider, intent: "project.continue", reason: "project_provider_pinned" };
    else if (routedProject.githubIssueNumber && listProviders(env).some(item => item.id === "manus" && item.available)) plan = { ...basePlan, route: "manus", provider: "manus", intent: "project.start", reason: "github_project_selected" };
    else throw new Error("PROJECT_PROVIDER_NOT_AVAILABLE");
  }
  plan = prepareCoreExecution(plan, { request: text, agents: createAgentGateway(env).list() });
  const saved = await stateRequest(env, "/intake", "POST", {
    updateId: update.update_id, chatId: message.chat.id, ownerId: message.from.id, text, plan,
    inputAttachments: attachmentDocument ? [{ fileName: safeTelegramFilename(attachmentDocument.file_name || "telegram-attachment.bin"), mimeType: String(attachmentDocument.mime_type || "application/octet-stream").slice(0, 120), sizeBytes: Math.max(0, Number(attachmentDocument.file_size) || 0) }] : []
  });
  if (saved.duplicate && saved.job?.dispatchState !== "pending") {
    await telegramSend(env, message.chat.id, "درخواستت قبلاً دریافت شده است.");
    return { accepted: true, duplicate: true, jobId: saved.job.id, plan: saved.job.plan || null };
  }

  const route = plan.route;
  statusRef.jobId = saved.job.id;
  await startJobStatus(env, saved.job, "📨 درخواست دریافت شد؛ SYNORA در حال تحلیل و انتخاب مسیر مناسب است...");
  await setExecutionStep(env, saved.job.id, "analyze", "completed", "درخواست تحلیل و مسیر اولیه مشخص شد.");
  if (route === "github") {
    await setExecutionStep(env, saved.job.id, "review", "running", "در حال ساخت بسته بررسی GitHub.");
    await setJobStatus(env, saved.job.id, message.chat.id, "🐙 در حال ارسال درخواست به پل GitHub...");
    const job = await submitToGitHubInbox(saved.job, message, env);
    await setExecutionStep(env, job.id, "review", "completed", "درخواست در GitHub ثبت شد.");
    await setExecutionStep(env, job.id, "approval", "waiting", "اجرای تغییرات تا تأیید انسانی متوقف می‌ماند.");
    await setJobStatus(env, job.id, message.chat.id, "✅ درخواست به GitHub ارسال شد و در انتظار بررسی و تأیید انسانی است.");
    return {
      accepted: true, jobId: job.id, provider: "github-bridge",
      githubIssue: job.githubIssueNumber, githubIssueUrl: job.githubIssueUrl, routeReason: plan.reason, intent: plan.intent, plan
    };
  }

  if (route === "manus") {
    await setExecutionStep(env, saved.job.id, "prepare", "running", "در حال آماده‌سازی پروژه و زمینه اجرا.");
    await setJobStatus(env, saved.job.id, message.chat.id, attachmentDocument ? "📎 فایل دریافت شد؛ در حال اعتبارسنجی و انتقال امن به Manus..." : "🟠 در حال آماده‌سازی و ارسال درخواست به Manus...");
    const active = activeBeforeRoute;
    const resolution = projectResolution;
    let project = resolution.project;
    if (!project) {
      const createdProject = await stateRequest(env, "/projects/new", "POST", {
        chatId: message.chat.id, ownerId: message.from.id, name: text.replace(/\s+/g, " ").slice(0, 70)
      });
      project = createdProject.project;
    } else if (active.project?.id !== project.id) {
      await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/select", "POST", {
        chatId: message.chat.id, ownerId: message.from.id
      });
    }
    const continuing = Boolean(project.taskId);
    if (!workerOrigin) throw new Error("MANUS_WEBHOOK_ORIGIN_MISSING");
    await registerManusWebhook(env, workerOrigin.replace(/\/$/, "") + "/manus/webhook");
    const coordinatorClaim = isProjectExecutionIntent(plan.intent)
      ? await stateRequest(env, "/jobs/" + saved.job.id + "/claim", "POST", {})
      : null;
    if (coordinatorClaim && !coordinatorClaim.acquired) {
      return { accepted: true, duplicate: true, jobId: saved.job.id, plan };
    }
    let executionBrief = "";
    if (isProjectExecutionIntent(plan.intent) && !attachmentDocument) {
      // SYNORA is the manager; external reviewers are optional helpers, never a preflight gate.
      // Start the primary Manus execution immediately and consult other agents only when needed.
      const coordinatorPath = "/jobs/" + saved.job.id + "/coordinator";
      const recordCoordinator = async (taskId, status, detail) => {
        try {
          await stateRequest(env, coordinatorPath, "POST", { taskId, status, detail });
        } catch {
          // Coordinator bookkeeping is observational and must not block project execution.
        }
      };
      await recordCoordinator("analyze", "running", "تحلیل اولیه درخواست توسط SYNORA.");
      await recordCoordinator("analyze", "completed", "درخواست تحلیل شد؛ Manus مجری اصلی پروژه است.");
      await recordCoordinator("architecture", "skipped", "بررسی معماری پیشینی اختیاری است؛ در صورت نیاز هنگام اجرا از عامل کمکی استفاده می‌شود.");
      await recordCoordinator("independent_review", "skipped", "بازبینی مستقل پیشینی اختیاری است و مانع شروع یا ادامه پروژه نمی‌شود.");
      executionBrief = "";
      await recordCoordinator("implement", "running", "Manus بدون انتظار برای عامل‌های کمکی اجرای پروژه را آغاز می‌کند.");
    }
    const job = await submitToManus(saved.job, env, project, attachmentDocument, executionBrief, Boolean(coordinatorClaim?.acquired));
    await setExecutionStep(env, job.id, "prepare", "completed", "پروژه و Task آماده و ثبت شدند.");
    await setExecutionStep(env, job.id, "execute", "running", "Manus اجرای Task را پذیرفته است.");
    if (armedContinuation && !parsed.explicit) await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/select", "POST", { chatId: message.chat.id, ownerId: message.from.id, continueNext: false });
    await setJobStatus(env, job.id, message.chat.id, "⏳ Manus درخواست را پذیرفت؛ مرحله اجرا آغاز شد و نتیجه پس از بررسی به تلگرام تحویل می‌شود.");
    return {
      accepted: true, jobId: job.id, provider: "manus", taskId: job.taskId,
      projectId: project.id, continued: continuing, projectResolution: resolution.reason, intent: plan.intent, plan
    };
  }

  const provider = route;
  const providerLabel = provider === "gemini" ? "Google Gemini" : provider === "groq" ? "Groq" : provider === "openrouter" ? "OpenRouter" : provider;
  let textProject = routedProject && (armedContinuation || projectResolution.reason === "explicitly_opened_empty_project" || projectResolution.reason === "project_name_match") ? routedProject : null;
  if (!textProject) {
    const createdProject = await stateRequest(env, "/projects/new", "POST", {
      chatId: message.chat.id, ownerId: message.from.id, name: text.replace(/\\s+/g, " ").slice(0, 70)
    });
    textProject = createdProject.project;
  } else if (activeBeforeRoute.project?.id !== textProject.id) {
    await stateRequest(env, "/projects/" + encodeURIComponent(textProject.id) + "/select", "POST", { chatId: message.chat.id, ownerId: message.from.id, continueNext: false });
  }
  const storedHistory = Array.isArray(textProject.conversation) ? textProject.conversation : [];
  // Telegram includes the replied-to message in every reply update. Use that
  // exact payload as the primary source; durable job lookup only enriches it.
  const replyContext = buildReplyHistory({
    storedHistory,
    parentJob: replyParentJob,
    replyMessage: message.reply_to_message || null
  });
  if (isSynoraReply(message.reply_to_message) && replyContext.answerChars === 0) {
    await telegramSend(env, message.chat.id,
      "نتوانستم متن پاسخ قبلی SYNORA را بازیابی کنم؛ برای جلوگیری از پاسخ بدون زمینه، درخواست به مدل ارسال نشد. لطفاً روی پاسخ نهایی SYNORA دوباره Reply بزن.");
    return { accepted: false, reason: "reply_context_unavailable" };
  }
  const history = replyContext.history;
  const modelOverride = textProject.provider === provider ? textProject.model || null : null;
  await updateCoordinatorTask(env, saved.job.id, "analyze", "running", "تحلیل درخواست و تعیین مسیر اجرا آغاز شد.");
  await updateCoordinatorTask(env, saved.job.id, "analyze", "completed", "درخواست و مسیر اجرا توسط SYNORA تحلیل شد.");
  await updateCoordinatorTask(env, saved.job.id, "respond", "running", "مدل اصلی در حال تولید پاسخ است.");
  await setJobStatus(env, saved.job.id, message.chat.id, "📤 در حال ارسال درخواست به " + providerLabel + "...");
  await setExecutionStep(env, saved.job.id, "prepare", "completed", "زمینه آماده شد؛ منبع=" + replyContext.source + "؛ پیام‌های تاریخچه=" + history.length + "؛ طول پاسخ قبلی=" + replyContext.answerChars + " نویسه؛ درخواست اصلی=" + replyContext.originalRequestChars + " نویسه؛ Job والد=" + (replyContext.parentJobFound ? "یافت‌شده" : "یافت‌نشده") + ".");
  await setExecutionStep(env, saved.job.id, "execute", "running", "مدل متنی در حال پاسخ‌گویی است.");
  const providerPrompt = buildReplyPrompt(text, replyContext);
  const job = await submitToTextProvider(saved.job, provider, env, null, text => setJobStatus(env, saved.job.id, message.chat.id, text.replace(provider, providerLabel)), history, modelOverride, textProject.id, providerPrompt);
  await updateCoordinatorTask(env, job.id, "respond", "completed", "پاسخ از مدل اصلی دریافت شد.", String(job.resultMessage || "").slice(0, 8000));
  await setExecutionStep(env, job.id, "execute", "completed", "پاسخ از مدل دریافت شد.");

  const independentReview = await dispatchIndependentResponseReview({
    job: saved.job,
    coordinator: plan.execution.coordinator,
    primaryProvider: provider,
    response: String(job.resultMessage || ""),
    gateway: createAgentGateway(env),
    updateTask: (taskId, status, detail, output) => updateCoordinatorTask(env, job.id, taskId, status, detail, output)
  });
  const textQuality = evaluateTextResponseQuality({
    resultText: String(job.resultMessage || ""),
    provider: job.provider || provider,
    model: job.model || modelOverride || "",
    independentReview
  });
  await stateRequest(env, "/jobs/" + job.id + "/verification", "POST", textQuality);
  const reviewCompleted = independentReview.status === "completed";
  const verifyDetail = reviewCompleted
    ? "بازبینی مدل دوم ثبت شد؛ این بررسی به‌تنهایی صحت factual ادعاها را اثبات نمی‌کند."
    : "داوری مستقل انجام نشد؛ فقط دریافت پاسخ غیرخالی بررسی شد.";
  if (reviewCompleted) {
    await updateCoordinatorTask(env, job.id, "verify", "running", "بازبینی مستقل تکمیل شد؛ ثبت نتیجه کنترل کیفیت آغاز می‌شود.");
  }
  await updateCoordinatorTask(env, job.id, "verify", reviewCompleted ? "completed" : "skipped", verifyDetail);
  await setExecutionStep(env, job.id, "verify", reviewCompleted ? "completed" : "skipped", verifyDetail);
  if (armedContinuation && !parsed.explicit) await stateRequest(env, "/projects/" + encodeURIComponent(textProject.id) + "/select", "POST", { chatId: message.chat.id, ownerId: message.from.id, continueNext: false });
  await setJobStatus(env, job.id, message.chat.id, reviewCompleted
    ? "🟡 پاسخ از " + providerLabel + " دریافت شد و یک مدل مستقل آن را بازبینی کرد؛ صحت قطعی تضمین نشده است."
    : "🟡 پاسخ از " + providerLabel + " دریافت شد؛ بازبینی مستقل انجام نشد.");
  if (textProject) {
    const nextConversation = [...history, { role: "user", content: text }, { role: "assistant", content: String(job.resultMessage || "") }].slice(-40);
    await stateRequest(env, "/projects/" + encodeURIComponent(textProject.id) + "/touch", "POST", {
      chatId: message.chat.id, ownerId: message.from.id, state: "running", provider, model: job.model || modelOverride || null,
      conversation: nextConversation, jobId: job.id
    });
  }
  const attribution = formatProviderAttribution(job.provider || provider, job.model);
  await updateCoordinatorTask(env, job.id, "deliver", "running", "در حال تحویل پاسخ به تلگرام.");
  await setExecutionStep(env, job.id, "deliver", "running", "در حال تحویل پاسخ به تلگرام.");
  await deliverJobTextOnce(env, job.id, message.chat.id, "provider:" + job.id + ":result", String(job.resultMessage || "درخواستت انجام شد.") + "\n\n" + attribution);
  await updateCoordinatorTask(env, job.id, "deliver", "completed", "پاسخ با موفقیت به تلگرام تحویل شد.");
  await setExecutionStep(env, job.id, "deliver", "completed", "پاسخ با موفقیت به تلگرام تحویل شد.");
  return { accepted: true, jobId: job.id, provider, completed: true, routeReason: plan.reason, intent: plan.intent, plan };
}

function pemToBytes(pem) {
  const base64 = pem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, "");
  const binary = atob(base64);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function getManusWebhookPublicKey(env) {
  if (manusPublicKeyCache.value && Date.now() < manusPublicKeyCache.expiresAt) return manusPublicKeyCache.value;
  const response = await fetch("https://api.manus.ai/v2/webhook.publicKey", {
    headers: { "x-manus-api-key": env.MANUS_API_KEY },
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.public_key) throw new Error("manus_webhook_key_unavailable");
  manusPublicKeyCache = { value: data.public_key, expiresAt: Date.now() + 3600000 };
  return data.public_key;
}

async function verifyManusWebhook(request, rawBody, env) {
  const signature = request.headers.get("x-webhook-signature") || "";
  const timestamp = request.headers.get("x-webhook-timestamp") || "";
  if (!signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;

  const bodyBytes = new TextEncoder().encode(rawBody);
  const digest = await crypto.subtle.digest("SHA-256", bodyBytes);
  const bodyHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const signedContent = new TextEncoder().encode(timestamp + "." + request.url + "." + bodyHash);
  let signatureBytes;
  try {
    signatureBytes = Uint8Array.from(atob(signature), char => char.charCodeAt(0));
    const publicKey = await getManusWebhookPublicKey(env);
    const imported = await crypto.subtle.importKey(
      "spki", pemToBytes(publicKey),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false, ["verify"]
    );
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", imported, signatureBytes, signedContent);
  } catch {
    return false;
  }
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function normalizeManusAttachment(file) {
  if (!file || typeof file !== "object") return null;
  const url = safeHttpsUrl(file.url || file.download_url || file.file_url);
  if (!url) return null;
  const fileName = safeTelegramFilename(file.file_name || file.filename || file.name || "manus-output.bin");
  const mimeType = String(file.mime_type || file.content_type || file.mimeType || "application/octet-stream").slice(0, 120);
  const sizeBytes = Number(file.size_bytes || file.size || 0);
  return { ...file, url, file_name: fileName, filename: fileName, mime_type: mimeType, size_bytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0 };
}

function collectManusAttachments(detailAttachments, messages, expectsArtifact = false) {
  return resolveManusAttachments(detailAttachments, messages, expectsArtifact)
    .map(normalizeManusAttachment).filter(Boolean);
}


const MANUS_ARCHIVE_PREVIEW_BRANCH = "rebuild/telegram-hub-v1";

function collectAllManusAttachments(detailAttachments, messages) {
  const candidates = [
    ...(Array.isArray(detailAttachments) ? detailAttachments : []),
    ...(Array.isArray(messages) ? messages : []).flatMap(item =>
      item?.type === "assistant_message" ? (item.assistant_message?.attachments || []) : [])
  ];
  const seen = new Set();
  const attachments = [];
  for (const candidate of candidates) {
    const attachment = normalizeManusAttachment(candidate);
    if (!attachment || seen.has(attachment.url)) continue;
    seen.add(attachment.url);
    attachments.push(attachment);
    if (attachments.length >= 10) break;
  }
  return attachments;
}

async function archiveLatestManusTaskToPreview(env) {
  const listed = await getManusTasks(env, {
    limit: 50,
    order: "desc",
    sort: "last_activity",
    status: ["stopped"]
  });
  const tasks = Array.isArray(listed?.data) ? listed.data : [];
  const latest = tasks.find(task =>
    task && String(task.status || "").toLowerCase() === "stopped"
    && task.has_running_background_jobs !== true
    && /^[a-zA-Z0-9_-]{8,100}$/.test(String(task.id || ""))
  );
  if (!latest) throw new Error("MANUS_NO_COMPLETED_TASK_FOUND");
  const result = await archiveManusTaskToPreview(env, latest.id);
  return { ...result, taskTitle: String(latest.title || "").slice(0, 120), taskUrl: latest.task_url || null };
}

async function archiveManusTaskToPreview(env, taskId) {
  const safeTaskId = String(taskId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(safeTaskId)) throw new Error("INVALID_MANUS_TASK_ID");

  const detail = await getManusTaskDetail(env, safeTaskId);
  const task = detail.task || detail;
  const actualTaskId = String(task.id || task.task_id || "");
  if (actualTaskId !== safeTaskId) throw new Error("MANUS_TASK_DETAIL_MISMATCH");
  const taskStatus = String(task.status || task.agent_status || "");
  if (task.has_running_background_jobs === true) {
    throw new Error("MANUS_TASK_BACKGROUND_JOBS_RUNNING");
  }
  if (taskStatus !== "stopped") {
    throw new Error("MANUS_TASK_NOT_STOPPED_" + String(taskStatus || "unknown").slice(0, 40));
  }

  let cursor;
  let messages = [];
  let attachments = collectAllManusAttachments(task.attachments || detail.attachments, []);
  const seenCursors = new Set();
  for (let page = 0; page < 10 && attachments.length < 10; page++) {
    const history = await getManusTaskMessages(env, safeTaskId, {
      order: "desc",
      limit: 100,
      ...(cursor ? { cursor } : {})
    });
    messages = messages.concat(history.messages || []);
    attachments = collectAllManusAttachments(task.attachments || detail.attachments, messages);
    const nextCursor = history.next_cursor || null;
    if (!nextCursor || seenCursors.has(nextCursor)) break;
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  if (!attachments.length) throw new Error("MANUS_TASK_HAS_NO_DOWNLOADABLE_ATTACHMENTS");

  const archived = await saveManusAttachmentsToGitHub(
    env,
    safeTaskId,
    attachments,
    MANUS_ARCHIVE_PREVIEW_BRANCH
  );
  if (archived.length !== attachments.length || archived.some(item => item.verification?.githubIntegrity !== true || !item.verification?.sha256)) {
    throw new Error("MANUS_PREVIEW_ARCHIVE_INTEGRITY_NOT_CONFIRMED");
  }
  return { taskId: safeTaskId, taskStatus, archived };
}

async function registerManusWebhook(env, callbackUrl) {
  const headers = { "x-manus-api-key": env.MANUS_API_KEY };
  const readError = data => {
    const code = String(data?.error?.code || data?.code || data?.error_code || "").slice(0, 100);
    const message = String(data?.error?.message || data?.message || data?.error || "").slice(0, 240);
    return { upstream_code: code || null, upstream_message: message || null };
  };
  const listResponse = await fetch("https://api.manus.ai/v2/webhook.list", {
    headers,
    signal: AbortSignal.timeout(10000)
  });
  const listData = await listResponse.json().catch(() => ({}));
  if (!listResponse.ok || listData.ok !== true || (listData.data !== undefined && !Array.isArray(listData.data))) {
    const error = new Error("manus_webhook_list_failed");
    error.stage = "list";
    error.upstream_status = listResponse.status;
    error.upstream_ok = typeof listData.ok === "boolean" ? listData.ok : null;
    error.upstream_data_type = Array.isArray(listData.data) ? "array" : typeof listData.data;
    error.upstream_keys = Object.keys(listData).slice(0, 12).join(",").slice(0, 160) || null;
    Object.assign(error, readError(listData));
    throw error;
  }
  // Some successful Manus responses omit data when the account has no webhooks.
  // Treat that response as an empty list and proceed to webhook.create.
  const webhooks = Array.isArray(listData.data) ? listData.data : [];
  const existing = webhooks.find(item => item.url === callbackUrl && item.status === "active");
  if (existing) return { created: false, status: "already_active" };
  const createResponse = await fetch("https://api.manus.ai/v2/webhook.create", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ url: callbackUrl }),
    signal: AbortSignal.timeout(15000)
  });
  const createData = await createResponse.json().catch(() => ({}));
  if (!createResponse.ok || createData.ok !== true || !createData.webhook?.id) {
    const error = new Error("manus_webhook_create_failed");
    error.stage = "create";
    error.upstream_status = createResponse.status;
    Object.assign(error, readError(createData));
    throw error;
  }
  return { created: true, status: createData.webhook.status || "active" };
}

async function handleManusWebhook(request, env) {
  if (!env.MANUS_API_KEY || !env.TELEGRAM_BOT_TOKEN || !env.HUB_STATE) {
    return json({ ok: false, error: "not_configured" }, 503);
  }
  const rawBody = await request.text();
  if (rawBody.length > 256000) return json({ ok: false, error: "payload_too_large" }, 413);
  if (!await verifyManusWebhook(request, rawBody, env)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  let event;
  try { event = JSON.parse(rawBody); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  let detail = event.task_detail || {};
  const taskId = String(detail.task_id || event.task_id || "");
  if (taskId) {
    const safeEvent = {
      eventId: String(event.event_id || "").slice(0, 120),
      eventType: String(event.event_type || "unknown").slice(0, 100),
      timestamp: event.timestamp || event.created_at || detail.updated_at || null,
      taskStatus: String(detail.status || detail.agent_status || "").slice(0, 80),
      stopReason: String(detail.stop_reason || detail.reason || "").slice(0, 160),
      errorCode: String(detail.error_code || detail.code || detail.error?.code || "").slice(0, 120),
      errorMessage: String(detail.error_message || detail.error?.message || detail.message || "").replace(/[\r\n]+/g, " ").slice(0, 500),
      requestId: String(event.request_id || detail.request_id || "").slice(0, 120),
      toolName: String(detail.tool_name || detail.tool || "").slice(0, 120),
      attachments: Array.isArray(detail.attachments) ? detail.attachments.slice(0, 10).map(file => ({
        name: String(file.file_name || file.filename || "").slice(0, 120),
        mimeType: String(file.mime_type || file.content_type || "").slice(0, 100),
        size: Number(file.size_bytes || file.size || 0) || null
      })) : []
    };
    await stateRequest(env, "/diagnostics/" + encodeURIComponent(taskId), "POST", safeEvent).catch(() => {});
  }
  if (event.event_type !== "task_stopped") return json({ ok: true, ignored: true });
  const eventId = String(event.event_id || "");
  if (!eventId || !taskId) return json({ ok: false, error: "invalid_event" }, 400);

  const claim = await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/claim", "POST", {});
  if (!claim.acquired) return json({ ok: true, duplicate: true });

  let taskStopLockId = null;
  let activeJob = null;
  try {
    const lookup = await stateRequest(env, "/tasks/" + encodeURIComponent(taskId));
    const job = lookup.job;
    if (!job) throw new Error("MANUS_TASK_JOB_NOT_FOUND");
    activeJob = job;
    if (job.selfCorrection?.status === "requested"
      && !isFreshManusCompletionEvent(event, detail, job.selfCorrection.sentAt)) {
      // Webhook payloads can omit timestamps. Reconcile against Manus' canonical
      // task detail and assistant-message history before classifying the callback.
      let canonicalDetail = null;
      let correctionMessages = [];
      try {
        canonicalDetail = await getManusTaskDetail(env, taskId);
        const canonicalTask = canonicalDetail?.task || canonicalDetail;
        if (canonicalTask && typeof canonicalTask === "object") detail = { ...detail, ...canonicalTask };
      } catch {
        canonicalDetail = null;
      }
      if (!isFreshManusCompletionEvent(event, detail, job.selfCorrection.sentAt, canonicalDetail)) {
        try {
          const history = await getManusTaskMessages(env, taskId, { order: "desc", limit: 100 });
          correctionMessages = Array.isArray(history?.messages) ? history.messages : [];
        } catch {
          correctionMessages = [];
        }
      }
      if (!isFreshManusCompletionEvent(event, detail, job.selfCorrection.sentAt, canonicalDetail, correctionMessages)) {
        // Do not permanently consume an unverifiable callback. Release its claim
        // and ask Manus to retry so a transiently incomplete detail response
        // cannot strand the same-task correction cycle.
        await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/release", "POST", {}).catch(() => {});
        return json({
          ok: false,
          error: "correction_result_not_yet_verifiable",
          retryable: true,
          jobId: job.id
        }, 503);
      }
    }
    if (["completed", "completed_with_warnings", "cancelled"].includes(job.state)) {
      await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/done", "POST", {});
      return json({ ok: true, duplicate: true, alreadyFinalized: true, jobId: job.id });
    }
    // Manus can emit different event IDs for the same stopped task. Serialize
    // all such callbacks by task ID so only one callback runs the QA/delivery
    // pipeline at a time. Follow-up submissions and correction rounds release
    // or reset this lock explicitly.
    taskStopLockId = "manus-task-stop:" + taskId;
    const taskStopClaim = await stateRequest(env, "/events/" + encodeURIComponent(taskStopLockId) + "/claim", "POST", {});
    if (!taskStopClaim.acquired) {
      // Another callback for this Task is still processing. Keep this event
      // retryable instead of permanently consuming it; the active callback may
      // fail and release its Task lock.
      await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/release", "POST", {});
      return json({ ok: false, error: "task_already_processing", retryable: true, jobId: job.id }, 503);
    }
    const taskUrl = safeHttpsUrl(detail.task_url) || safeHttpsUrl(job.taskUrl);
    const message = String(detail.message || "Manus اجرای این وظیفه را متوقف کرده است.");
    const { deliveryBase } = manusDeliveryIdentity(taskId, detail);
    if (detail.stop_reason === "ask") {
      const coordinator = job.plan?.execution?.coordinator;
      if (coordinator?.tasks?.some(item => item.id === "implement" && item.status === "running")) {
        await stateRequest(env, "/jobs/" + job.id + "/coordinator", "POST", { taskId: "implement", status: "waiting", detail: "Manus برای ادامه اجرا به پاسخ کاربر نیاز دارد." });
      }
      await setJobStatus(env, job.id, job.chatId, "❔ Manus برای ادامه کار به پاسخ شما نیاز دارد.");
      const options = Array.isArray(detail.question_expectation?.options) ? detail.question_expectation.options : [];
      await stateRequest(env, "/jobs/" + job.id + "/waiting", "POST", { message, options, provider: "manus" });
      const prompt = [
        message,
        options.length ? "گزینه‌ها:\n" + options.map((item, index) => (index + 1) + ". " + String(item)).join("\n") : ""
      ].filter(Boolean).join("\n\n");
      await telegramSend(env, job.chatId, prompt + "\n\n" + formatProviderAttribution("manus"));
    } else {
      // Acknowledge Manus completion before archive downloads, independent review,
      // and correction checks. Keep this best-effort so Telegram status cannot
      // block the verified artifact-delivery pipeline.
      await setJobStatus(env, job.id, job.chatId,
        "⏳ Manus کار را تمام کرد؛ SYNORA در حال دریافت خروجی‌ها و کنترل کیفیت است. پس از تأیید، فایل‌ها و گزارش نهایی ارسال می‌شوند."
      ).catch(() => {});
      // Always read the latest assistant message. Task-level attachments may
      // contain an older revision even when the task detail already has files.
      // During self-correction this is essential: QA must inspect the corrected
      // revision, not the pre-correction archive.
      let historyMessages = [];
      try {
        const history = await getManusTaskMessages(env, taskId, { order: "desc", limit: 100 });
        historyMessages = history.messages || [];
      } catch {
        historyMessages = [];
      }
      const sourceAttachments = collectManusAttachments(detail.attachments, historyMessages, requestExpectsArtifact(job.text));
      // Keep every revision in the archive, but gate and deliver only the
      // newest version of each versioned self-correction artifact.
      const finalAttachments = selectFinalManusAttachments(sourceAttachments);

      await setJobStatus(env, job.id, job.chatId, "🔍 نتیجه آماده شد؛ در حال کنترل کیفیت متن و فایل‌های خروجی...");
      let committedAttachments = [];
      let artifactError = null;
      if (sourceAttachments.length) {
        try {
          committedAttachments = await saveManusAttachmentsToGitHub(env, taskId, sourceAttachments, MANUS_ARCHIVE_PREVIEW_BRANCH);
        } catch (error) {
          artifactError = error.code || "GITHUB_ARTIFACT_DELIVERY_FAILED";
        }
      }
      const committedByUrl = new Map(committedAttachments.map(item => [String(item.sourceUrl || ""), item]));
      const finalCommitted = finalAttachments.map(file => committedByUrl.get(String(file.url || "")) || null);
      const expectsArtifact = requestExpectsArtifact(job.text);
      const artifactReview = await dispatchIndependentArtifactReview({
        request: job.text,
        artifacts: finalAttachments.map((file, index) => ({
          fileName: file.file_name || file.filename || "output",
          contentPreview: finalCommitted[index]?.verification?.contentPreview || ""
        })),
        gateway: createAgentGateway(env),
        preferredProvider: (job.plan?.execution?.coordinator?.tasks || []).find(item => item.id === "independent_review")?.executor || "",
        primaryProvider: "manus",
        priorStageEvidence: job.selfCorrection?.status === "requested"
          ? (job.selfCorrection?.stageEvidence || job.selfCorrection?.lastQuality?.artifactEvidence || [])
          : []
      });
      const preDeliveryQuality = evaluateExecutionQuality({
        request: job.text,
        resultText: message,
        expectsArtifact,
        deliveryRequired: false,
        artifacts: finalAttachments.map((file, index) => ({
          fileName: file.file_name || file.filename || "output",
          validation: finalCommitted[index]?.verification || null,
          archived: finalCommitted[index]?.verification?.githubIntegrity === true
            && Boolean(finalCommitted[index]?.verification?.sha256),
          delivered: true
        })),
        archiveError: artifactError,
        archiveVerified: sourceAttachments.length > 0 && committedAttachments.length === sourceAttachments.length
          && committedAttachments.every(item => item.verification?.githubIntegrity === true),
        artifactReview,
        receivedArtifactCount: finalAttachments.length
      });
      // Persist the first quality decision before any early return into the
      // same-task correction loop. This is separate from final delivery quality.
      await stateRequest(env, "/jobs/" + job.id + "/preverification", "POST", preDeliveryQuality);
      // A stopped follow-up from the same Manus task closes the correction
      // cycle only when the new pre-delivery quality gate passes.
      if (preDeliveryQuality.status === "passed" && job.selfCorrection?.status === "requested") {
        await stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
          action: "resolved", quality: preDeliveryQuality
        });
      }
      const correctionAttempts = Number(job.selfCorrection?.attempts || 0);
      let correction = { requested: false, reason: "not_attempted" };
      let correctionSendError = null;
      try {
        correction = await requestSelfCorrection({
          request: job.text,
          taskId,
          report: preDeliveryQuality,
          attempts: correctionAttempts,
          claimCorrection: () => stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
            action: "claim", quality: preDeliveryQuality
          }),
          sendCorrection: (existingTaskId, prompt) => sendManusTaskMessage(env, existingTaskId, prompt),
          markRequested: detail => stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
            action: "requested", detail
          }),
          markReview: detail => stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
            action: "review", detail
          })
        });
      } catch (error) {
        correctionSendError = String(error?.code || error?.message || "MANUS_CORRECTION_SEND_FAILED").slice(0, 180);
        const correctionFailureMessage = error?.correctionSent
          ? "⚠️ پیام اصلاح به Manus ارسال شد، اما ثبت تأیید ارسال در SYNORA کامل نشد؛ نتیجه ارسال نامطمئن است."
          : "⚠️ ارسال اصلاح خودکار به Manus تأیید نشد؛ نتیجه ارسال نامطمئن است.";
        await setJobStatus(env, job.id, job.chatId,
          correctionFailureMessage + " شناسه پیگیری: " + job.id
          + "\nعلت: " + correctionSendError);
      }
      const correctionClaim = correction.claim || null;
      if (correction.requested) {
        await setJobStatus(env, job.id, job.chatId,
          "🔁 کنترل کیفیت ایرادهایی پیدا کرد؛ گزارش به Manus برگشت داده شد. تلاش اصلاح "
          + correction.attempt + " از " + MAX_SELF_CORRECTION_ATTEMPTS + " آغاز شد.");
        // The next task_stopped callback is the result of this correction round.
        await stateRequest(env, "/events/" + encodeURIComponent(taskStopLockId) + "/release", "POST", {});
        await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/done", "POST", {});
        return json({ ok: true, correctionRequested: true, jobId: job.id });
      }
      const correctionExhausted = preDeliveryQuality.status !== "passed"
        && (Boolean(correctionSendError) || !correctionClaim?.acquired || correctionAttempts >= MAX_SELF_CORRECTION_ATTEMPTS);
      await setExecutionStep(env, job.id, "execute", "completed",
        correctionExhausted
          ? "Manus اجرا را متوقف کرد؛ سقف اصلاح خودکار بررسی شد."
          : "Manus اجرای Task را متوقف کرد و نتیجه برای کنترل کیفیت آماده است.");
      if (correctionExhausted && !correctionSendError) {
        const detail = correctionAttempts >= MAX_SELF_CORRECTION_ATTEMPTS
          ? "حداکثر دفعات اصلاح انجام شد؛ خروجی همچنان از دروازه کیفیت عبور نکرد."
          : "درخواست اصلاح به علت وضعیت ثبت‌شده یا ناموفق بودن claim آغاز نشد؛ بررسی دستی لازم است.";
        await stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
          action: "review", detail
        }).catch(() => {});
      }
      await stateRequest(env, "/jobs/" + job.id + "/completion", "POST", {
        eventId, message, provider: "manus", model: null,
        attachments: committedAttachments.length ? committedAttachments : sourceAttachments
      });
      // Deliver Manus' readable response before attempting any file transfer.
      // A ZIP/document upload or fallback-link failure must never suppress the text answer.
      const textResponseMissing = !String(message || "").trim();
      let textDeliveryFailure = null;
      {
        const responseText = textResponseMissing
          ? "Manus اجرای Task را متوقف کرد، اما متن پاسخ قابل بازیابی نبود. وضعیت فایل‌ها و نتیجه کنترل کیفیت در پیام‌های بعدی همین درخواست گزارش می‌شود."
          : message + "\n\n" + formatProviderAttribution("manus");
        try {
          await deliverJobTextOnce(env, job.id, job.chatId, deliveryBase + ":message", responseText);
        } catch (error) {
          textDeliveryFailure = String(error?.code || error?.message || "telegram_text_delivery_failed").slice(0, 160);
          // The durable claim can fail before Telegram is contacted. In that
          // narrow case, make one direct best-effort text send so a state-store
          // outage cannot hide the actual Manus answer from the user.
          if (error?.code === "hub_state_request_failed") {
            try {
              const fallbackText = appendRequestReference(withWorkflowStatus(job, responseText), job.id);
              await telegramSend(env, job.chatId, fallbackText, null);
              textDeliveryFailure = null;
            } catch (fallbackError) {
              textDeliveryFailure = String(fallbackError?.code || fallbackError?.message || "telegram_text_fallback_failed").slice(0, 160);
            }
          }
        }
      }

      // Only quality-approved artifacts may enter the final Telegram delivery path.

      const deliveredIndices = new Set();
      const deliveryFailures = [];
      for (let index = 0; !correctionExhausted && index < finalAttachments.slice(0, 10).length; index++) {
        const attachment = finalAttachments[index];
        try {
          const delivery = await deliverTelegramOnce(env, deliveryBase + ":file:" + index, () =>
            telegramSendManusDocument(env, job.chatId, attachment));
          const result = delivery.result;
          if (result?.validation?.ok || (delivery.duplicate && delivery.state === "done")) deliveredIndices.add(index);
          else deliveryFailures.push({ fileName: String(attachment.file_name || attachment.filename || "output"), reason: "artifact_validation_not_confirmed" });
        } catch (error) {
          deliveryFailures.push({
            fileName: String(attachment.file_name || attachment.filename || "output"),
            reason: String(error.code || error.message || "telegram_delivery_failed").slice(0, 160)
          });
        }
      }

      const undelivered = correctionExhausted ? [] : finalAttachments.filter((file, index) => !deliveredIndices.has(index));
      const fallbackLinks = undelivered.map(file => {
        const link = safeHttpsUrl(file.url);
        return link ? "• " + String(file.file_name || file.filename || "فایل خروجی") + "\n" + link : "";
      }).filter(Boolean);
      if (fallbackLinks.length) {
        await deliverTelegramOnce(env, deliveryBase + ":fallback-links", () =>
          telegramSend(env, job.chatId, "برخی فایل‌ها به‌صورت پیوست ارسال نشدند؛ لینک دریافت مستقیم:\n" + fallbackLinks.join("\n")));
      }


      const archiveVerified = sourceAttachments.length > 0 && committedAttachments.length === sourceAttachments.length
        && committedAttachments.every(item => item.verification?.githubIntegrity === true);
      const deliveryVerified = finalAttachments.length > 0 && deliveredIndices.size === finalAttachments.length;
      const qualityReport = evaluateExecutionQuality({
        request: job.text,
        resultText: message,
        expectsArtifact: expectsArtifact,
        artifacts: finalAttachments.map((file, index) => ({
          fileName: file.file_name || file.filename || "output",
          received: true,
          validation: finalCommitted[index]?.verification || null,
          archived: finalCommitted[index]?.verification?.githubIntegrity === true
            && Boolean(finalCommitted[index]?.verification?.sha256),
          delivered: deliveredIndices.has(index),
          deliveryFailure: deliveryFailures.find(item =>
            item.fileName === String(file.file_name || file.filename || "output"))?.reason || null
        })),
        archiveError: artifactError,
        archiveVerified,
        deliveryFailures,
        receivedArtifactCount: finalAttachments.length
      });
      let qualityStatus = qualityReport.status;
      const warnings = qualityReport.warnings;
      if (textResponseMissing) {
        warnings.push("Manus متن پاسخ قابل بازیابی تحویل نداد؛ پیام وضعیت به‌جای پاسخ محتوایی ارسال شد.");
        if (qualityStatus === "passed") qualityStatus = "warning";
        qualityReport.status = qualityStatus;
        qualityReport.warnings = warnings;
      }
      if (qualityStatus !== "failed" && archiveVerified && !correctionExhausted && finalAttachments.length && job.projectId) {
        try {
          const committedBySource = new Map(committedAttachments.map(item => [String(item.sourceUrl || ""), item]));
          const finalCommittedForWorkspace = finalAttachments.map(item => committedBySource.get(String(item.url || ""))).filter(Boolean);
          await persistManusWorkspaceArtifacts(env, job, taskId, finalCommittedForWorkspace);
        } catch (error) {
          const detail = String(error?.code || error?.message || "WORKSPACE_WRITEBACK_FAILED").slice(0, 180);
          warnings.push("ثبت خروجی در synora-workspace انجام نشد: " + detail);
          qualityStatus = "warning";
          qualityReport.status = "warning";
          qualityReport.warnings = warnings;
        }
      }
      if (correctionSendError) warnings.push("ارسال اصلاح خودکار به Manus ناموفق بود: " + correctionSendError);
      const coordinatorTasks = job.plan?.execution?.coordinator?.tasks || [];
      const coordinatorUpdate = async (taskId, status, detailText) => {
        const current = coordinatorTasks.find(item => item.id === taskId);
        if (!current || ["completed", "blocked", "skipped"].includes(current.status)) return;
        try {
          if (current.status === "planned" && status !== "running" && status !== "skipped") {
            await stateRequest(env, "/jobs/" + job.id + "/coordinator", "POST", { taskId, status: "running", detail: "مرحله آغاز شد." });
          }
          await stateRequest(env, "/jobs/" + job.id + "/coordinator", "POST", { taskId, status, detail: detailText });
        } catch {
          // Manager ledger failures must not interrupt artifact validation or delivery.
        }
      };
      const coordinatorIntent = job.plan?.execution?.coordinator?.intent || "conversation";
      if (coordinatorIntent === "conversation" || coordinatorIntent === "knowledge") {
        // Manus-backed conversational jobs use respond -> verify -> deliver.
        // They do not have an implement task; complete the actual DAG in order.
        await coordinatorUpdate("analyze", "completed", "درخواست توسط SYNORA تحلیل شد.");
        await coordinatorUpdate("respond", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "پاسخ قابل تأیید از Manus دریافت نشد." : "پاسخ متنی از Manus دریافت شد.");
        const reviewTask = coordinatorTasks.find(item => item.id === "independent_review");
        if (reviewTask && !["completed", "blocked", "skipped"].includes(reviewTask.status)) {
          await coordinatorUpdate("independent_review", "skipped",
            "برای این مسیر Manus بازبین مستقل جداگانه اجرا نشده است.");
        }
        await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "اعتبارسنجی پاسخ ناموفق بود." : "کنترل کیفیت پاسخ انجام شد.");
      } else if (coordinatorIntent === "media.create") {
        await coordinatorUpdate("generate", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "تولید رسانه خروجی قابل تأیید نداشت." : "Manus تولید رسانه را به پایان رساند.");
        await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "اعتبارسنجی فایل رسانه ناموفق بود." : "فایل رسانه بررسی شد.");
      } else if (coordinatorIntent === "research") {
        await coordinatorUpdate("research", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "جمع‌آوری شواهد کامل نشد." : "شواهد از Task Manus دریافت شد.");
        await coordinatorUpdate("synthesize", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "ترکیب یافته‌ها انجام نشد." : "یافته‌ها در پاسخ نهایی ترکیب شدند.");
        await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "بررسی پوشش شواهد ناموفق بود." : "پوشش و کیفیت پاسخ بررسی شد.");
      } else {
        await coordinatorUpdate("implement", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "کنترل کیفیت نشان داد خروجی قابل تأیید نیست." : "Manus اجرای پروژه را متوقف و نتیجه را تحویل داد.");
        await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
          qualityStatus === "failed" ? "اعتبارسنجی خروجی ناموفق بود." : "کنترل کیفیت خروجی انجام شد.");
      }
      await setExecutionStep(env, job.id, "verify", qualityStatus === "failed" ? "blocked" : "completed",
        qualityStatus === "passed" ? "کنترل کیفیت خروجی موفق بود." : "نتیجه با هشدارهای کنترل کیفیت ثبت شد.");
      await setExecutionStep(env, job.id, "deliver", "running", "در حال تحویل متن و فایل‌های تأییدشده به تلگرام.");

      if (qualityStatus === "passed" && sourceAttachments.length) {
        await setJobStatus(env, job.id, job.chatId, "✅ کنترل کیفیت موفق: " + sourceAttachments.length + " فایل بررسی شد؛ صحت آرشیو و تحویل تلگرام تأیید شد.");
      } else if (qualityStatus !== "passed") {
        const headline = qualityStatus === "failed" ? "❌ کنترل کیفیت خروجی ناموفق بود." : "⚠️ کار انجام شد، اما کنترل کیفیت کامل نشد.";
        await setJobStatus(env, job.id, job.chatId, headline + "\n" + warnings.join("\n"));
      }
      if (textDeliveryFailure) {
        warnings.push("تحویل پاسخ متنی Manus به تلگرام تأیید نشد: " + textDeliveryFailure);
        if (qualityStatus === "passed") qualityStatus = "warning";
        qualityReport.status = qualityStatus;
        qualityReport.warnings = warnings;
      }
      await coordinatorUpdate("deliver", (deliveryFailures.length || correctionExhausted || Boolean(textDeliveryFailure) || textResponseMissing) ? "blocked" : "completed",
        correctionExhausted ? "تحویل فایل پس از پایان دفعات اصلاح متوقف شد."
          : textDeliveryFailure ? "تحویل پاسخ متنی به تلگرام تأیید نشد."
            : textResponseMissing ? "متن پاسخ از Manus دریافت نشد؛ فقط پیام وضعیت ارسال شد."
              : deliveryFailures.length ? "تحویل کامل فایل‌ها تأیید نشد." : "نتیجه به کاربر تحویل داده شد.");
      await setExecutionStep(env, job.id, "deliver", (deliveryFailures.length || correctionExhausted) ? "blocked" : "completed",
        correctionExhausted ? "تحویل فایل متوقف شد؛ خروجی پس از دو تلاش اصلاح همچنان تأیید کیفیت نگرفت."
          : textDeliveryFailure ? "تحویل پاسخ متنی تأیید نشد؛ جزئیات در گزارش ثبت شده است."
            : textResponseMissing ? "پاسخ متنی از Manus بازیابی نشد؛ پیام وضعیت ارسال شد."
              : deliveryFailures.length
                ? "تحویل یک یا چند پیوست تأیید نشد؛ جزئیات در گزارش کنترل کیفیت ثبت شده است."
                : "ارسال‌های نتیجه با موفقیت انجام شد و رسید هر پیام و فایل ثبت شد.");
      // This is the terminal transition. Persist final quality only after all
      // Telegram sends/receipts and Workspace write-back have finished.
      await stateRequest(env, "/jobs/" + job.id + "/verification", "POST", qualityReport);
      if (warnings.some(item => String(item).includes("synora-workspace")) && committedAttachments.length) {
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
          action: "writeback_pending", detail: "Verified archive is retained; retry workspace persistence without rerunning Manus."
        });
      }
    }
    await stateRequest(env, "/events/" + encodeURIComponent(taskStopLockId) + "/done", "POST", {});
    await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/done", "POST", {});
    return json({ ok: true, delivered: true, jobId: job.id });
  } catch (error) {
    const errorCode = String(error?.code || error?.message || "MANUS_CALLBACK_PROCESSING_FAILED").slice(0, 120);
    const errorMessage = String(error?.message || errorCode).replace(/[\r\n]+/g, " ").slice(0, 500);
    // A callback is not complete until quality, Workspace persistence and all
    // Telegram receipts are committed. Keep the job non-terminal and release
    // both leases so webhook retry or scheduled recovery can resume safely.
    if (activeJob?.id) {
      await setJobStatus(env, activeJob.id, activeJob.chatId,
        "⚠️ نتیجه Manus دریافت شده، اما پردازش نهایی کامل نشد. SYNORA آن را برای بازیابی نگه داشت.\n"
        + "علت: " + errorMessage + "\nشناسه پیگیری: " + activeJob.id).catch(() => {});
    }
    await stateRequest(env, "/events/" + encodeURIComponent(eventId) + "/release", "POST", {}).catch(() => {});
    if (taskStopLockId) await stateRequest(env, "/events/" + encodeURIComponent(taskStopLockId) + "/release", "POST", {}).catch(() => {});
    if (error?.message === "hub_state_request_failed") return json({ ok: false, error: "job_not_found" }, 404);
    return json({ ok: false, error: "callback_processing_failed", retryable: true, recorded: Boolean(activeJob?.id) }, 503);
  }
}

function diagnosticFields(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 3) return [];
  const allowed = /(status|error|fail|stop|reason|code|request.?id|trace.?id|task.?id|event.?type|created.?at|updated.?at|timestamp|agent.?status|waiting.?for)/i;
  const rows = [];
  for (const [key, item] of Object.entries(value).slice(0, 50)) {
    if (!allowed.test(key)) continue;
    if (item === null || ["string", "number", "boolean"].includes(typeof item)) {
      const rendered = String(item).replace(/[\r\n]+/g, " ").slice(0, 200);
      if (rendered) rows.push(key + "=" + rendered);
    } else if (depth < 3 && item && typeof item === "object") {
      rows.push(...diagnosticFields(item, depth + 1));
    }
  }
  return rows.slice(0, 24);
}

function diagnosticText(value, depth = 0) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(item => diagnosticText(item, depth + 1)).filter(Boolean).join(" ");
  if (!value || typeof value !== "object" || depth > 4) return "";
  if (typeof value.text === "string") return value.text;
  if (typeof value.content === "string") return value.content;
  return Object.values(value).map(item => diagnosticText(item, depth + 1)).filter(Boolean).join(" ");
}

function diagnosticTimestamp(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "";
  const date = new Date(number < 1e12 ? number * 1000 : number);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

function safeDiagnosticMessage(value) {
  return String(value || "")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+/gi, "$1[redacted]")
    .replace(/(api[_ -]?key\s*[:=]\s*)[^\s,;]+/gi, "$1[redacted]")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 3000);
}

function buildManusDiagnostics(detail, history, webhookEvents = []) {
  const task = detail?.task || detail?.task_detail || {};
  const messages = Array.isArray(history?.messages) ? history.messages : [];
  const eventTypes = [...new Set(messages.map(item => String(item?.type || item?.event_type || "unknown")))].slice(0, 12);
  const webhookRows = (Array.isArray(webhookEvents) ? webhookEvents : []).slice(-10).map((event, index) => {
    const fields = [
      "event=" + String(event.eventType || "unknown"),
      event.timestamp ? "time=" + diagnosticTimestamp(event.timestamp) : "",
      event.taskStatus ? "status=" + event.taskStatus : "",
      event.stopReason ? "stop_reason=" + event.stopReason : "",
      event.errorCode ? "error_code=" + event.errorCode : "",
      event.errorMessage ? "message=" + safeDiagnosticMessage(event.errorMessage) : "",
      event.requestId ? "request_id=" + event.requestId : "",
      event.toolName ? "tool=" + event.toolName : "",
      event.attachments?.length ? "attachments=" + event.attachments.map(file => file.name + (file.mimeType ? " (" + file.mimeType + ")" : "")).join(", ") : ""
    ].filter(Boolean);
    return "Webhook " + (index + 1) + " · " + fields.join("; ");
  });
  const rows = [
    "گزارش تشخیصی تکمیلی Manus (فقط‌خواندنی)",
    "وضعیت Task: " + String(task.status || detail?.status || "نامشخص"),
    "Task ID: " + String(task.id || task.task_id || "نامشخص"),
    "زمان آخرین فعالیت: " + (diagnosticTimestamp(task.last_activity_at || task.updated_at) || "نامشخص"),
    "کلیدهای Task: " + Object.keys(task).slice(0, 28).join(", "),
    ...diagnosticFields(detail).map(item => "پاسخ API · " + item),
    ...diagnosticFields(task).map(item => "Task · " + item),
    "Webhookهای ذخیره‌شده: " + (Array.isArray(webhookEvents) ? webhookEvents.length : 0),
    ...webhookRows,
    "تعداد رویدادهای بررسی‌شده: " + messages.length,
    "انواع رویدادها: " + (eventTypes.join(", ") || "موجود نیست")
  ];

  // Put the newest tool calls first. The Telegram message is length-limited,
  // so generic event rows must never crowd out the evidence needed to diagnose failures.
  const toolEvents = messages.filter(item => item?.type === "tool_used" || item?.type === "tool_call" || item?.type === "tool_result").slice(0, 25);
  if (toolEvents.length) {
    rows.push("آخرین فراخوانی‌های ابزار (جدیدترین ابتدا):");
    for (const item of toolEvents) {
      const tool = item?.tool_used || item?.tool_call || item?.tool_result || {};
      const eventId = String(item?.id || item?.event_id || "").slice(0, 100);
      const toolName = String(tool.tool || item?.tool || "نامشخص").slice(0, 80);
      const status = String(tool.status || item?.status || "نامشخص").slice(0, 40);
      const brief = safeDiagnosticMessage(tool.brief || tool.message?.action || "").slice(0, 180);
      const description = safeDiagnosticMessage(tool.description || tool.message?.param || "").slice(0, 240);
      const time = diagnosticTimestamp(item?.timestamp || item?.created_at);
      rows.push("ابزار · " + toolName + " · " + status + (time ? " · " + time : "")
        + (eventId ? "\n  event_id=" + eventId : "")
        + (brief ? "\n  خلاصه: " + brief : "")
        + (description ? "\n  شرح: " + description : ""));
    }
  } else {
    rows.push("رویداد اجرای ابزار در خروجی verbose مشاهده نشد.");
  }

  const errors = messages.filter(item => item?.type === "error_message").slice(0, 20);
  for (const item of errors) {
    const error = item.error_message || {};
    rows.push("خطای Manus · " + safeDiagnosticMessage(error.error_type || "unknown")
      + " · " + safeDiagnosticMessage(error.content || ""));
  }

  const recent = messages.slice(0, 20);
  for (const [index, item] of recent.entries()) {
    const type = String(item?.type || item?.event_type || "unknown");
    const payload = item?.assistant_message || item?.user_message || item?.status_update || item?.message || item;
    const fields = [...new Set(diagnosticFields(item).concat(diagnosticFields(payload)))].slice(0, 5);
    const time = diagnosticTimestamp(item?.timestamp || item?.created_at);
    const eventId = String(item?.id || "").slice(0, 80);
    rows.push("رویداد " + (index + 1) + " · " + type + (time ? " · " + time : "")
      + (eventId ? " · id=" + eventId : "")
      + (fields.length ? "\n  " + fields.join("; ") : ""));
  }


  const userMessages = messages.filter(item => item?.type === "user_message").slice(0, 2).reverse();
  if (userMessages.length) {
    rows.push("آخرین درخواست‌های ثبت‌شده:");
    for (const item of userMessages) {
      const body = safeDiagnosticMessage(diagnosticText(item?.user_message?.content ?? item?.user_message ?? item?.content));
      if (body) rows.push("درخواست: " + body);
    }
  }

  return rows.join("\n");
}


function buildManusAssistantTail(history, maxMessages = 4) {
  const messages = (Array.isArray(history?.messages) ? history.messages : [])
    .filter(item => item?.type === "assistant_message")
    .slice(0, maxMessages)
    .reverse();
  const output = [];
  for (const item of messages) {
    const body = String(diagnosticText(item?.assistant_message?.content ?? item?.assistant_message ?? item?.content ?? item?.message?.content) || "")
      .replace(/(Bearer\\s+)[A-Za-z0-9._~+\\/-]+/gi, "$1[redacted]")
      .replace(/(api[_ -]?key\\s*[:=]\\s*)[^\\s,;]+/gi, "$1[redacted]")
      .trim();
    if (!body) continue;
    const stamp = diagnosticTimestamp(item?.timestamp || item?.created_at) || "زمان نامشخص";
    const attachments = Array.isArray(item?.assistant_message?.attachments)
      ? item.assistant_message.attachments.slice(0, 6).map(file =>
          String(file?.file_name || file?.filename || "فایل") +
          (file?.mime_type ? " (" + String(file.mime_type).slice(0, 50) + ")" : "")
        ).join("، ")
      : "";
    const fullText = stamp + " · پیام کامل Manus\\n" + body + (attachments ? "\\nپیوست‌ها: " + attachments : "");
    for (let offset = 0, part = 1; offset < fullText.length; offset += 3300, part++) {
      const chunk = fullText.slice(offset, offset + 3300);
      output.push((fullText.length > 3300 ? "بخش " + part + " از پیام Manus:\\n" : "") + chunk);
    }
  }
  return output;
}

async function answerTelegramCallback(env, callbackId, text = "") {
  await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/answerCallbackQuery", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackId, ...(text ? { text: String(text).slice(0, 180) } : {}) }),
    signal: AbortSignal.timeout(8000)
  }).catch(() => {});
}

async function sendProjectStatus(env, chatId, project, isActive) {
  let status = project.state || "نامشخص";
  if (project.taskId) { try { const detail = await getManusTaskDetail(env, project.taskId); status = detail.task?.status || status; } catch {} }
  const labels = { running: "در حال اجرا", waiting: "منتظر پاسخ", stopped: "متوقف‌شده", error: "خطا", completed: "آخرین مرحله تکمیل شده", new: "در انتظار اولین درخواست" };
  const lifecycleLabel = project.lifecycleStatus === "paused" ? "⏸ متوقف در SYNORA" : "▶️ فعال";
  const taskInfo = project.taskId ? "\nTask ID: " + project.taskId + (project.taskUrl ? "\nمشاهده جزئیات در Manus: " + project.taskUrl : "") : project.provider ? "\nعامل پروژه: " + project.provider + (project.model ? "\nمدل: " + project.model : "") : "\nهنوز عامل یا Task برای این پروژه ثبت نشده است.";
  const activity = Number(project.activityAt || project.updatedAt || project.createdAt || 0);
  const activityText = activity ? new Date(activity).toLocaleString("fa-IR") : "ثبت نشده";
  const githubText = project.githubRepo ? "\nGitHub: " + project.githubRepo + "\nشاخه: " + project.githubBranch + (project.githubUrl ? "\n" + project.githubUrl : "") : "";
  const descriptionText = project.description ? "\nتوضیحات: " + project.description : "";
  const keyboard = { inline_keyboard: [
    ...(project.githubIssueUrl ? [[{ text: "🐙 باز کردن Issue اصلی GitHub", url: project.githubIssueUrl }]] : []),
    [{ text: "⚙️ مدیریت چرخه عمر", callback_data: "project:manage:" + project.id }],
    [{ text: project.lifecycleStatus === "paused" ? "▶️ ازسرگیری پروژه" : "⏸ توقف پروژه", callback_data: "project:" + (project.lifecycleStatus === "paused" ? "resume:" : "pause:") + project.id }],
    [{ text: "🕘 آخرین فعالیت و خروجی", callback_data: "project:latest:" + project.id }, { text: "📚 تاریخچه پروژه", callback_data: "project:history:" + project.id }],
    ...(project.lifecycleStatus !== "paused" && (project.taskId || project.provider) ? [[{ text: "▶️ ادامه همین پروژه", callback_data: "project:continue:" + project.id }]] : []),
    ...(project.taskId ? [[{ text: "📨 پیام‌های همین Task", callback_data: "project:messages" }], [{ text: "🧪 گزارش تشخیصی خطا", callback_data: "project:diagnostics" }]] : [])
  ] };
  await telegramSend(env, chatId, (isActive ? "پروژه فعال: " : "وضعیت پروژه: ") + project.name
    + "\nوضعیت Task: " + (labels[status] || status) + "\nوضعیت چرخه عمر: " + lifecycleLabel
    + "\nآخرین فعالیت: " + activityText + descriptionText + githubText + taskInfo, keyboard);
}

async function sendProjectManagement(env, chatId, project) {
  const paused = project.lifecycleStatus === "paused";
  await telegramSend(env, chatId,
    "⚙️ مدیریت پروژه: " + project.name
    + "\nتوضیحات: " + (project.description || "ثبت نشده")
    + "\nوضعیت: " + (paused ? "متوقف" : "فعال")
    + "\nمخزن: " + (project.githubRepo || "متصل نیست")
    + "\nشاخه: " + (project.githubBranch || "ثبت نشده")
    + "\n\nبرای تغییر نام: /project_rename نام جدید"
    + "\nبرای توضیحات: /project_description توضیحات پروژه"
    + "\nبرای اتصال GitHub: /project_link owner/repository branch"
    + "\nاین فرمان‌ها روی پروژه فعال اعمال می‌شوند؛ ابتدا پروژه را انتخاب کن.",
    { inline_keyboard: [
      [{ text: paused ? "▶️ ازسرگیری" : "⏸ توقف", callback_data: "project:" + (paused ? "resume:" : "pause:") + project.id }],
      [{ text: "✏️ تغییر نام", callback_data: "project:rename:" + project.id }, { text: "📝 توضیحات", callback_data: "project:description:" + project.id }],
      [{ text: "🔗 اتصال GitHub", callback_data: "project:github:" + project.id }],
      [{ text: "🕘 آخرین فعالیت و خروجی", callback_data: "project:latest:" + project.id }],
      [{ text: "📚 تاریخچه کامل پروژه", callback_data: "project:history:" + project.id }],
      [{ text: "🔗 حذف پیوند GitHub", callback_data: "project:github-unlink:" + project.id }],
      [{ text: "📌 نمایش وضعیت پروژه", callback_data: "project:status:" + project.id }]
    ] });
}

async function sendProjectHistory(env, chatId, ownerId, projectId) {
  const query = "?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId);
  const result = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/history" + query);
  const lines = ["📚 تاریخچه پروژه: " + result.project.name];
  if (result.project.description) lines.push("توضیحات: " + result.project.description);
  lines.push("وضعیت: " + (result.project.lifecycleStatus === "paused" ? "متوقف" : "فعال"));
  if (result.project.githubRepo) lines.push("GitHub: " + result.project.githubRepo + " · " + result.project.githubBranch);
  for (const event of result.project.lifecycleHistory || []) {
    lines.push("• " + new Date(event.at).toLocaleString("fa-IR") + " — " + event.type + (event.detail ? ": " + event.detail : ""));
  }
  if ((result.jobs || []).length) {
    lines.push("", "درخواست‌ها و خروجی‌های اخیر:");
    for (const job of result.jobs) {
      lines.push("\n• " + new Date(job.createdAt || job.updatedAt || Date.now()).toLocaleString("fa-IR")
        + " — " + (job.state || "نامشخص") + " · " + (job.provider || "عامل نامشخص")
        + "\nدرخواست: " + String(job.text || "").slice(0, 240)
        + (job.resultMessage ? "\nخروجی: " + job.resultMessage.slice(0, 900) : "")
        + (job.attachments?.length ? "\nفایل‌ها: " + job.attachments.map(item => item.file_name).join("، ") : ""));
    }
  }
  if ((result.conversation || []).length) {
    lines.push("", "گفت‌وگوی ذخیره‌شده:");
    for (const item of result.conversation.slice(-40)) lines.push((item.role === "assistant" ? "پاسخ: " : "درخواست: ") + String(item.content || "").slice(0, 500));
  }
  if (!(result.jobs || []).length && !(result.conversation || []).length) lines.push("", "هنوز تاریخچه اجرایی ثبت نشده است.");
  await telegramSendLongText(env, chatId, lines.join("\n").slice(0, 12000), "");
}

async function sendProjectLatest(env, chatId, ownerId, projectId) {
  const query = "?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId);
  const result = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/history" + query);
  const job = result.jobs?.[0];
  if (!job) { await telegramSend(env, chatId, "برای این پروژه هنوز فعالیت یا خروجی ثبت نشده است."); return; }
  const lines = ["🕘 آخرین فعالیت پروژه: " + result.project.name,
    "وضعیت: " + job.state, "عامل: " + (job.provider || "نامشخص"),
    "درخواست: " + String(job.text || "").slice(0, 1200)];
  const latestConversationAnswer = [...(result.conversation || [])].reverse().find(item => item.role === "assistant")?.content || "";
  const latestOutput = job.resultMessage || latestConversationAnswer;
  if (latestOutput) lines.push("", "آخرین خروجی:", String(latestOutput).slice(0, 5000));
  if (job.attachments?.length) lines.push("", "فایل‌های خروجی:", ...job.attachments.map(item => "• " + item.file_name + (item.url ? "\n" + item.url : "")));
  await telegramSendLongText(env, chatId, lines.join("\n").slice(0, 10000), "");
}

async function verifyGithubProjectReference(env, repository, branch) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) throw new Error("GITHUB_PROJECTS_NOT_CONFIGURED");
  const headers = {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token.trim(),
    "user-agent": "SYNORA-Telegram-Hub",
    "x-github-api-version": "2022-11-28"
  };
  const repoResponse = await fetch("https://api.github.com/repos/" + repository, {
    headers, signal: AbortSignal.timeout(12000)
  });
  if (repoResponse.status === 404) throw new Error("GITHUB_REPOSITORY_NOT_FOUND");
  if (!repoResponse.ok) throw new Error("GITHUB_REPOSITORY_VERIFY_FAILED");
  const repoData = await repoResponse.json();
  const branchResponse = await fetch("https://api.github.com/repos/" + repository + "/branches/" + encodeURIComponent(branch), {
    headers, signal: AbortSignal.timeout(12000)
  });
  if (branchResponse.status === 404) throw new Error("GITHUB_BRANCH_NOT_FOUND");
  if (!branchResponse.ok) throw new Error("GITHUB_BRANCH_VERIFY_FAILED");
  return { defaultBranch: String(repoData.default_branch || "").slice(0, 200) };
}

async function fetchTelegramGitHubProjectIssue(env, issueNumber, withComments = false) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  const number = Number(issueNumber);
  if (typeof token !== "string" || !token.trim()) throw new Error("GITHUB_PROJECTS_NOT_CONFIGURED");
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("GITHUB_PROJECT_NUMBER_INVALID");
  const headers = {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token.trim(),
    "user-agent": "SYNORA-Telegram-Hub",
    "x-github-api-version": "2022-11-28"
  };
  const base = "https://api.github.com/repos/saeidsalimibh38-prog/SYNORA/issues/" + number;
  const response = await fetch(base, { headers, signal: AbortSignal.timeout(12000) });
  const issue = await response.json().catch(() => ({}));
  if (!response.ok || issue.pull_request) throw new Error("GITHUB_PROJECT_ISSUE_LOOKUP_FAILED");
  let comments = [];
  if (withComments) {
    const commentResponse = await fetch(base + "/comments?per_page=100", { headers, signal: AbortSignal.timeout(12000) });
    const data = await commentResponse.json().catch(() => []);
    if (!commentResponse.ok || !Array.isArray(data)) throw new Error("GITHUB_PROJECT_COMMENTS_LOOKUP_FAILED");
    comments = data.slice(-8).map(item => ({
      user: String(item.user?.login || "unknown").slice(0, 60),
      createdAt: String(item.created_at || ""),
      body: String(item.body || "").slice(0, 700)
    }));
  }
  return { issue, comments };
}

async function listTelegramGitHubProjects(env, chatId, ownerId) {
  const result = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
  const projects = (result.projects || []).filter(project => Number.isSafeInteger(Number(project.githubIssueNumber)) && Number(project.githubIssueNumber) > 0);
  const items = await Promise.all(projects.slice(0, 30).map(async project => {
    try {
      const { issue } = await fetchTelegramGitHubProjectIssue(env, project.githubIssueNumber);
      return { project, issue, available: true };
    } catch (error) {
      return { project, issue: null, available: false, error: String(error?.message || "lookup_failed") };
    }
  }));
  return items;
}

async function handlePersistentMenuText(message, env, raw) {
  const chatId = message.chat.id, ownerId = message.from.id;
  const send = (text, page = "home", markup = null) => telegramSend(env, chatId, text, markup || persistentKeyboard(page, env));
  const pageText = {
    "💬 گفت‌وگو": ["home", "💬 انجام کار و گفت‌وگو", "درخواستت را مستقیم در همین گروه بنویس. SYNORA آن را تحلیل می‌کند و عامل مناسب را انتخاب می‌کند."],
    "📁 پروژه‌ها": ["projects", "📁 پروژه‌های من", "مدیریت پروژه‌های SYNORA، پروژه‌های متصل به GitHub و Workspace."],
    "📊 پیگیری": ["tracking", "📊 پیگیری و دریافت خروجی", "درخواست‌های قبلی، گزارش‌ها، وضعیت پروژه‌ها و آرشیو خروجی‌ها."],
    "⚙️ ابزارها": ["tools", "⚙️ ابزارها و تنظیمات", "انتخاب عامل، پل GitHub، Guardian و ابزارهای بررسی."],
    "📦 آرشیو و ZIP": ["archive", "📦 آرشیو و فایل‌های ZIP", "آرشیو خروجی Taskهای متوقف‌شده Manus؛ این بخش Task جدیدی ایجاد نمی‌کند."],
    "🧠 عامل‌ها و انتخاب مدل": ["agents", "🧠 عامل‌ها و انتخاب مدل", "عامل آماده را از دکمه‌های پایین انتخاب کن."]
  };
  if (pageText[raw]) { const [p,t,d] = pageText[raw]; await send(t + "\n\n" + d, p); return true; }
  if (["🏠 خانه", "🏠 منوی اصلی"].includes(raw)) { await send("🏠 صفحه اصلی SYNORA\n\nبرای شروع، درخواستت را بنویس یا یکی از بخش‌ها را انتخاب کن.", "home"); return true; }
  if (raw === "↩️ بازگشت به خانه") { await send("🏠 صفحه اصلی SYNORA\n\nیکی از بخش‌های اصلی را انتخاب کن.", "home"); return true; }
  if (raw === "↩️ بازگشت به پیگیری") { await send("📊 پیگیری و دریافت خروجی", "tracking"); return true; }
  if (raw === "↩️ بازگشت به ابزارها") { await send("⚙️ ابزارها و تنظیمات", "tools"); return true; }
  if (raw === "📖 راهنما") { await telegramSendLongText(env, chatId, buildCommandsHelp(), ""); await send("منوی اصلی", "home"); return true; }

  if (raw === "📄 فهرست پروژه‌های SYNORA") {
    const result = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    if (!result.projects?.length) await send("هنوز پروژه‌ای ثبت نشده است.", "projects");
    else {
      const active = await stateRequest(env, "/projects/active?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
      const rows = result.projects.slice(0,12).flatMap(p => [[{text:(active.project?.id===p.id?"● ":"")+p.name.slice(0,34),callback_data:"project:select:"+p.id}], [{text:"⚙️ مدیریت "+p.name.slice(0,22),callback_data:"project:manage:"+p.id}], ...(p.taskId||p.provider?[[{text:"▶️ ادامه "+p.name.slice(0,24),callback_data:"project:continue:"+p.id}]]:[])]);
      await send("پروژه‌ها؛ برای انتخاب یا ادامه روی نام آن بزن:", "projects", {inline_keyboard:rows});
    } return true;
  }
  if (raw === "🐙 پروژه‌های GitHub") {
    const items = await listTelegramGitHubProjects(env, chatId, ownerId);
    if (!items.length) await send("هنوز پروژه‌ای با Issue متصل در GitHub ثبت نشده است.", "projects");
    else await send("پروژه‌های GitHub؛ برای جزئیات انتخاب کن:", "projects", {inline_keyboard:items.slice(0,12).map(({project,issue,available})=>[{text:(available?(issue.state==="open"?"🟢 ":"⚪ "):"⚠️ ")+String(issue?.title||project.name).slice(0,48),callback_data:"github-projects:detail:"+project.id}])});
    return true;
  }
  if (raw === "🆕 ساخت پروژه") {
    const created=await stateRequest(env,"/projects/new","POST",{chatId,ownerId,name:"پروژه جدید"});
    await send("پروژه جدید ساخته شد: "+created.project.name+"\nدرخواست بعدی‌ات را بنویس.", "projects"); return true;
  }
  if (raw === "📌 پروژه فعال") {
    const result=await stateRequest(env,"/projects/active?chatId="+encodeURIComponent(chatId)+"&ownerId="+encodeURIComponent(ownerId));
    if (!result.project) await send("پروژه فعالی وجود ندارد.","projects"); else await sendProjectStatus(env,chatId,result.project,true);
    return true;
  }
  if (raw === "🗂 پروژه‌های Workspace") {
    try {
      const projects=await createWorkspaceGateway(env).listProjects();
      if (!projects.length) await send("در Workspace پروژه‌ای ثبت نشده است.","projects");
      else await send("پروژه‌های Workspace؛ برای جزئیات انتخاب کن:","projects",{inline_keyboard:projects.slice(0,12).map(p=>[{text:String(p.name).slice(0,42)+" · "+p.status,callback_data:"workspace:detail:"+p.slug}])});
    } catch(e) { await send("خواندن Workspace ناموفق بود: "+String(e?.code||"WORKSPACE_READ_FAILED"),"projects"); }
    return true;
  }
  if (raw === "📊 گزارش آخر") { await reportLatestLedger({...message,text:"آخرین درخواست"},env); await send("منوی پیگیری","tracking"); return true; }
  if (raw === "🧾 درخواست‌های اخیر") {
    const result=await stateRequest(env,"/jobs?chatId="+encodeURIComponent(chatId)+"&ownerId="+encodeURIComponent(ownerId));
    const jobs=result.jobs||[], names={received:"دریافت‌شده",dispatching:"در حال ارسال",running:"در حال اجرا",completed:"تکمیل‌شده",completed_with_warnings:"تکمیل با هشدار",completed_with_errors:"تکمیل با خطا",error:"ناموفق",waiting_review:"در صف بررسی",waiting:"منتظر پاسخ"};
    const lines=jobs.slice(0,12).map((j,i)=>(i+1)+". "+String(j.text||"بدون متن").replace(/\s+/g," ").slice(0,85)+"\n"+(names[j.state]||j.state)+" · "+(j.provider||"خودکار")+"\nشناسه: "+j.id);
    await telegramSendLongText(env,chatId,lines.length?"درخواست‌های اخیر:\n\n"+lines.join("\n\n"):"هنوز درخواستی ثبت نشده است.","");
    await send("منوی پیگیری","tracking"); return true;
  }
  if (raw === "🔎 راهنمای پیگیری") { await send("برای پیگیری وضعیت درخواست، شناسه را از پیام نتیجه بردار و بفرست:\n/status JOB_ID","tracking"); return true; }
  if (raw === "📚 راهنمای گزارش کامل") { await send("برای گزارش کامل مراحل اجرا، عامل‌ها و رسیدهای تحویل:\n/ledger JOB_ID","tracking"); return true; }
  if (raw === "📈 وضعیت پروژه‌ها") {
    const result=await stateRequest(env,"/projects?chatId="+encodeURIComponent(chatId)+"&ownerId="+encodeURIComponent(ownerId));
    if (!result.projects?.length) await send("هنوز پروژه‌ای ثبت نشده است.","tracking");
    else await send("وضعیت کدام پروژه؟","tracking",{inline_keyboard:result.projects.slice(0,12).map(p=>[{text:p.name.slice(0,45),callback_data:"project:status:"+p.id}])});
    return true;
  }
  const archiveHelp={
    "📦 راهنمای ساخت ZIP":"برای ساخت ZIP همه فایل‌های Task:\n/archive_zip TASK_ID\nسپس:\n/archive_status TASK_ID",
    "📂 فایل‌های آرشیوشده":"برای دیدن فایل‌های آرشیوشده:\n/archive_status TASK_ID",
    "🗃 آرشیو یک Task":"برای آرشیو خروجی یک Task متوقف‌شده:\n/archive_task TASK_ID",
    "⏱ آرشیو آخرین Task":"برای آرشیو خروجی آخرین Task متوقف‌شده:\n/archive_latest"
  };
  if (archiveHelp[raw]) { await send(archiveHelp[raw],"archive"); return true; }
  if (raw === "🧠 عامل‌ها و انتخاب مدل") {
    const lines=listProviders(env).map(p=>"• "+p.label+" — "+(p.available?"آماده":p.mode==="planned"?"در صف اتصال":"نیازمند تنظیم"));
    await send("عامل‌های SYNORA:\n"+lines.join("\n"),"agents"); return true;
  }
  const providerMap={"🟣 Manus":"manus","🔵 Gemini":"gemini","🟢 Groq":"groq","🟠 OpenRouter":"openrouter"};
  if (providerMap[raw]) {
    const id=providerMap[raw], info=listProviders(env).find(p=>p.id===id);
    if (!info?.available) await send("این عامل آماده استفاده نیست.","agents");
    else { await stateRequest(env,"/settings/provider","POST",{provider:id,mode:"manual"}); await send("عامل فعال تغییر کرد: "+info.label,"agents"); }
    return true;
  }
  if (raw === "🤖 انتخاب خودکار") { await stateRequest(env,"/settings/provider","POST",{provider:"auto",mode:"auto"}); await send("انتخاب عامل به حالت خودکار برگشت.","agents"); return true; }
  if (raw === "🔗 پل GitHub") { await send("برای استفاده از پل GitHub، ابتدای درخواست بنویس:\nپل گیت‌هاب: توضیح کاری که باید از مسیر GitHub پیگیری شود","tools"); return true; }
  // Keep Guardian toggle and refresh controls available alongside the persistent menu.
  if (raw === "🛡 Guardian") {
    const [c,r]=await Promise.all([stateRequest(env,"/guardian/auto-control"),stateRequest(env,"/guardian/auto-run")]);
    await send(formatGuardianAutoStatus(c.control||{enabled:true},r.latest),"tools");
    await telegramSend(env, chatId, "کنترل‌های Guardian:", guardianControlKeyboard(c.control?.enabled !== false));
    return true;
  }
  if (raw === "🔎 بررسی سلامت") {
    await send("در حال بررسی سلامت GitHub، Workspace و Workflowها...","tools");
    try { const report=await runGuardianCheck(env,v=>stateRequest(env,"/guardian","POST",v)); await telegramSendLongText(env,chatId,formatGuardianReport(report),""); }
    catch(e) { await send("بررسی Guardian انجام نشد: "+String(e?.code||"GUARDIAN_CHECK_FAILED"),"tools"); }
    return true;
  }
  if (raw === "🛠 بررسی فرمان‌ها") {
    const checks=[]; try { await telegramSetCommands(env,chatId); checks.push("ثبت فرمان‌ها: موفق"); } catch { checks.push("ثبت فرمان‌ها: ناموفق"); }
    for (const scope of [{type:"chat",chat_id:String(chatId)},{type:"all_group_chats"},{type:"default"}]) {
      try { const cmds=await telegramGetCommands(env,scope); checks.push(scope.type+": "+(cmds.length?cmds.map(x=>"/"+x).join("، "):"فهرست خالی")); } catch { checks.push(scope.type+": خواندن ناموفق"); }
    }
    await send("بررسی فرمان‌های تلگرام:\n"+checks.join("\n"),"tools"); return true;
  }
  return false;
}

async function handleTelegramCallback(query, env) {
  const message = query.message;
  if (!message?.chat || String(message.chat.id) !== String(env.TELEGRAM_ALLOWED_CHAT_ID)
      || String(query.from?.id) !== String(env.TELEGRAM_OWNER_USER_ID)
      || !["group", "supergroup"].includes(message.chat.type)) {
    await answerTelegramCallback(env, query.id, "دسترسی مجاز نیست.");
    return;
  }
  await answerTelegramCallback(env, query.id);
  const chatId = message.chat.id, ownerId = query.from.id, data = String(query.data || "");
  if (data.startsWith("ledger:")) {
    const jobId = data.slice("ledger:".length);
    if (!/^[0-9a-f-]{36}$/i.test(jobId)) {
      await answerTelegramCallback(env, query.id, "شناسه گزارش معتبر نیست.");
      return;
    }
    await reportLedger({ ...message, from: query.from, text: "/ledger " + jobId }, env);
    return;
  }
  if (data === "menu:home") {
    await telegramEdit(env, chatId, message.message_id, "به SYNORA خوش آمدی. از چهار بخش زیر استفاده کن؛ برای شروع کار فقط کافی است پیام معمولی‌ات را در گروه بنویسی.", mainKeyboard());
    return;
  }
  if (data === "menu:work") {
    await telegramEdit(env, chatId, message.message_id, "💬 انجام کار و گفت‌وگو\n\nدرخواست، سؤال یا توضیح پروژه‌ات را همین‌جا به زبان عادی بنویس. SYNORA مسیر مناسب را انتخاب می‌کند. برای تغییر عامل، «انتخاب عامل» را بزن.", sectionKeyboard([
      [{ text: "🧠 انتخاب عامل هوش مصنوعی", callback_data: "menu:models" }]
    ]));
    return;
  }
  if (data === "menu:projects") {
    await telegramEdit(env, chatId, message.message_id, "📁 پروژه‌های من\n\nپروژه‌های عادی و متصل به GitHub را از همین بخش مدیریت کن.", sectionKeyboard([
      [{ text: "📂 فهرست پروژه‌های SYNORA", callback_data: "project:list" }],
      [{ text: "🐙 پروژه‌های GitHub", callback_data: "github-projects:list" }],
      [{ text: "🆕 ساخت پروژه جدید", callback_data: "project:new" }],
      [{ text: "📌 نمایش پروژه فعال", callback_data: "project:active" }],
      [{ text: "🗂 پروژه‌های ذخیره‌شده Workspace", callback_data: "workspace:list" }]
    ]));
    return;
  }
  if (data === "workspace:list") {
    try {
      const workspace = createWorkspaceGateway(env);
      const projects = await workspace.listProjects();
      if (!projects.length) {
        await telegramEdit(env, chatId, message.message_id, "در Workspace پروژه ثبت‌شده‌ای پیدا نشد.", sectionKeyboard([
          [{ text: "🔄 تلاش دوباره", callback_data: "workspace:list" }]
        ]));
      } else {
        const rows = projects.slice(0, 12).map(project => [{
          text: project.name.slice(0, 48) + " · " + project.status,
          callback_data: "workspace:detail:" + project.slug
        }]);
        rows.push([{ text: "↩️ بازگشت به پروژه‌های من", callback_data: "menu:projects" }]);
        await telegramEdit(env, chatId, message.message_id,
          "🗂 پروژه‌های ذخیره‌شده در Workspace\nشاخه: synora-workspace\n\nبرای مشاهده جزئیات، پروژه را انتخاب کن. این بخش فقط‌خواندنی است.",
          { inline_keyboard: rows });
      }
    } catch (error) {
      const code = String(error?.code || "WORKSPACE_READ_FAILED");
      await telegramEdit(env, chatId, message.message_id,
        code === "WORKSPACE_NOT_CONFIGURED"
          ? "اتصال خواندن Workspace هنوز روی این Worker تنظیم نشده است."
          : "خواندن Workspace ناموفق بود. کد خطا: " + code,
        sectionKeyboard([[{ text: "🔄 تلاش دوباره", callback_data: "workspace:list" }]]));
    }
    return;
  }
  if (data.startsWith("workspace:select:")) {
    const slug = data.slice("workspace:select:".length);
    try {
      const workspaceProject = await createWorkspaceGateway(env).getProject(slug);
      const selected = await stateRequest(env, "/projects/workspace/select", "POST", {
        chatId, ownerId, projectId: workspaceProject.project_id, name: workspaceProject.name
      });
      await telegramEdit(env, chatId, message.message_id,
        "📌 پروژه Workspace به پروژه فعال SYNORA متصل شد.\n\n" +
        "نام: " + selected.project.name + "\n" +
        "شناسه: " + selected.project.workspaceProjectId + "\n" +
        "مخزن: " + selected.project.workspaceRepo + "\n" +
        "شاخه: " + selected.project.workspaceBranch + "\n" +
        "مسیر: " + selected.project.workspacePath + "\n\n" +
        (selected.reused ? "پروژه قبلی بازیابی و فعال شد." : "پیوند پروژه ایجاد شد.") +
        "\n\nبرای شروع یا ادامه، درخواست بعدی‌ات را در همین گفتگو بنویس. SYNORA اطلاعات فعلی Workspace را می‌خواند و آن را به Manus می‌دهد. دسترسی نوشتن به Workspace هنوز فعال نیست.",
        sectionKeyboard([
          [{ text: "▶️ فعال‌سازی ادامه پروژه", callback_data: "project:continue:" + selected.project.id }],
          [{ text: "📁 فهرست پروژه‌های من", callback_data: "project:list" }],
          [{ text: "🗂 بازگشت به Workspace", callback_data: "workspace:list" }]
        ]));
    } catch (error) {
      await telegramEdit(env, chatId, message.message_id,
        "اتصال پروژه Workspace ناموفق بود. کد خطا: " + String(error?.code || error?.message || "WORKSPACE_LINK_FAILED"),
        sectionKeyboard([[{ text: "↩️ بازگشت به Workspace", callback_data: "workspace:list" }]]));
    }
    return;
  }
  if (data.startsWith("workspace:detail:")) {
    const slug = data.slice("workspace:detail:".length);
    try {
      const project = await createWorkspaceGateway(env).getProject(slug);
      const lines = [
        "📁 " + project.name,
        "شناسه: " + project.project_id,
        "وضعیت: " + project.status,
        "مخزن: " + project.repository,
        "شاخه: " + project.branch,
        "مسیر: " + project.path,
        "",
        "خلاصه:",
        project.summary || "ثبت نشده",
        "",
        "نقاط ورود:",
        ...(project.entry_points.length ? project.entry_points.map(item => "• " + item) : ["ثبت نشده"]),
        "",
        "وضعیت تست:",
        project.test_record ? [project.test_record.status, project.test_record.command, project.test_record.result].filter(Boolean).join(" — ") : "ثبت نشده",
        "",
        "README:",
        project.readme || "وجود ندارد",
        "",
        "این اطلاعات فقط خوانده شده‌اند؛ هیچ فایلی تغییر نکرده است."
      ];
      await telegramEdit(env, chatId, message.message_id, lines.join("\n").slice(0, 9000), sectionKeyboard([
        [{ text: "📌 استفاده به‌عنوان پروژه فعال SYNORA", callback_data: "workspace:select:" + project.project_id }],
        [{ text: "↩️ بازگشت به فهرست Workspace", callback_data: "workspace:list" }]
      ]));
    } catch (error) {
      await telegramEdit(env, chatId, message.message_id,
        "نمایش پروژه ممکن نشد. کد خطا: " + String(error?.code || "WORKSPACE_READ_FAILED"),
        sectionKeyboard([[{ text: "↩️ بازگشت به فهرست Workspace", callback_data: "workspace:list" }]]));
    }
    return;
  }
  if (data === "menu:tracking") {
    await telegramEdit(env, chatId, message.message_id, "📊 پیگیری و دریافت خروجی\n\nاینجا می‌توانی درخواست‌های قبلی، وضعیت پروژه‌ها و فایل‌های خروجی را مدیریت کنی.", sectionKeyboard([
      [{ text: "🧾 درخواست‌های اخیر", callback_data: "jobs:list" }],
      [{ text: "🔎 پیگیری با شناسه درخواست (/status)", callback_data: "status:help" }],
      [{ text: "📚 گزارش یکپارچه درخواست (/ledger)", callback_data: "ledger:help" }],
      [{ text: "📊 وضعیت پروژه‌ها", callback_data: "project:status" }],
      [{ text: "📦 آرشیو و ساخت ZIP", callback_data: "archive:menu" }]
    ]));
    return;
  }
  if (data === "status:help") {
    await telegramSend(env, chatId, "🔎 پیگیری درخواست\n\nشناسه پیگیری را از انتهای پیام نهایی پاسخ بردار و این فرمان را بفرست:\n/status JOB_ID\n\nاین گزارش وضعیت فعلی درخواست را نمایش می‌دهد.");
    return;
  }
  if (data === "ledger:help") {
    await telegramSend(env, chatId, "📚 گزارش یکپارچه SYNORA\n\nشناسه پیگیری را از انتهای پیام نهایی پاسخ بردار و این فرمان را بفرست:\n/ledger JOB_ID\n\nگزارش شامل مراحل اجرا، عامل استفاده‌شده، کنترل کیفیت و رسیدهای تحویل متن و فایل‌هاست.");
    return;
  }
  if (data === "archive:menu") {
    await telegramEdit(env, chatId, message.message_id, "📦 آرشیو و فایل‌های ZIP\n\nاین ابزارها فقط خروجی Taskهای Manus را در شاخه Preview آرشیو می‌کنند و Task جدیدی نمی‌سازند. شناسه Task را از پیام نتیجه Manus بردار و فرمان مربوط را بفرست.", sectionKeyboard([
      [{ text: "📦 راهنمای ساخت ZIP", callback_data: "archive:zip-help" }],
      [{ text: "📂 مشاهده فایل‌های آرشیوشده", callback_data: "archive:status-help" }],
      [{ text: "🗃 آرشیو خروجی Task", callback_data: "archive:task-help" }],
      [{ text: "⏱ آرشیو آخرین Task متوقف‌شده", callback_data: "archive:latest-help" }]
    ]));
    return;
  }
  if (data === "archive:zip-help") {
    await telegramSend(env, chatId, "📦 برای ساخت ZIP همه فایل‌های یک Task، این فرمان را با شناسه واقعی Task بفرست:\n/archive_zip TASK_ID\n\nپس از ثبت درخواست، برای دریافت لینک‌ها بفرست:\n/archive_status TASK_ID");
    return;
  }
  if (data === "archive:status-help") {
    await telegramSend(env, chatId, "📂 برای دیدن فایل‌ها و لینک‌های دانلود آرشیوشده این فرمان را با شناسه Task بفرست:\n/archive_status TASK_ID");
    return;
  }
  if (data === "archive:task-help") {
    await telegramSend(env, chatId, "🗃 برای آرشیو فایل‌های قابل دانلود یک Task متوقف‌شده این فرمان را با شناسه Task بفرست:\n/archive_task TASK_ID");
    return;
  }
  if (data === "archive:latest-help") {
    await telegramSend(env, chatId, "⏱ برای آرشیو خروجی آخرین Task متوقف‌شده این فرمان را بفرست:\n/archive_latest");
    return;
  }
  if (data === "menu:tools") {
    await telegramEdit(env, chatId, message.message_id, "⚙️ ابزارها و تنظیمات\n\nعامل‌ها، پروژه‌های متصل به GitHub و راهنمای SYNORA.", sectionKeyboard([
      [{ text: "🧠 عامل‌ها و انتخاب مدل", callback_data: "menu:models" }],
      [{ text: "🔗 راهنمای پل گیت‌هاب", callback_data: "bridge:help" }],
      [{ text: "🛡 وضعیت و کلید روشن/خاموش Guardian", callback_data: "guardian:panel" }],
      [{ text: "🔎 بررسی فوری سلامت SYNORA", callback_data: "guardian:run" }],
      [{ text: "🛠 بررسی سلامت فرمان‌های بات", callback_data: "commands:check" }],
      [{ text: "📖 راهنمای فرمان‌های پیشرفته", callback_data: "commands:help" }]
    ]));
    return;
  }
  if (data === "github-projects:list" || data === "github-projects:refresh") {
    const items = await listTelegramGitHubProjects(env, chatId, ownerId);
    if (!items.length) {
      await telegramEdit(env, chatId, message.message_id, "🐙 هنوز پروژه‌ای با Issue متصل در GitHub ثبت نشده است.\n\nوقتی یک پروژه از SYNORA اجرا شود، Issue اصلی آن اینجا نمایش داده می‌شود.", sectionKeyboard([
        [{ text: "🔄 به‌روزرسانی فهرست", callback_data: "github-projects:refresh" }]
      ]));
      return;
    }
    const rows = items.slice(0, 12).flatMap(({ project, issue, available }) => [
      [{
        text: (available ? (issue.state === "open" ? "🟢 " : "⚪ ") : "⚠️ ") + String(issue?.title || project.name).slice(0, 48),
        callback_data: "github-projects:detail:" + project.id
      }],
      [{ text: "▶️ ادامه پروژه", callback_data: "github-projects:continue:" + project.id },
       { text: "🗑 حذف از فهرست", callback_data: "project:delete:" + project.id }]
    ]);
    rows.push([{ text: "🔄 به‌روزرسانی فهرست", callback_data: "github-projects:refresh" }]);
    rows.push([{ text: "↩️ بازگشت به پروژه‌های من", callback_data: "menu:projects" }]);
    const openCount = items.filter(item => item.available && item.issue.state === "open").length;
    await telegramEdit(env, chatId, message.message_id, "🐙 پروژه‌های متصل به GitHub\n\nتعداد: " + items.length + " · باز: " + openCount + "\nپروژه را برای مشاهده جزئیات و مدیریت انتخاب کن.", { inline_keyboard: rows });
    return;
  }
  if (data.startsWith("github-projects:detail:")) {
    const projectId = data.slice("github-projects:detail:".length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listed.projects || []).find(item => item.id === projectId && item.githubIssueNumber);
    if (!project) { await telegramSend(env, chatId, "پروژه پیدا نشد یا به این حساب تعلق ندارد."); return; }
    const { issue, comments } = await fetchTelegramGitHubProjectIssue(env, project.githubIssueNumber, true);
    const lines = [
      "🐙 " + String(issue.title || project.name),
      "مخزن: saeidsalimibh38-prog/SYNORA",
      "شماره Issue: #" + issue.number,
      "وضعیت: " + (issue.state === "open" ? "باز" : "بسته"),
      "درخواست‌ها/Commentها: " + Number(issue.comments || 0),
      "آخرین به‌روزرسانی: " + String(issue.updated_at || "نامشخص"),
      "",
      "آخرین فعالیت‌ها:"
    ];
    if (comments.length) for (const comment of comments.slice(-5)) lines.push("• @" + comment.user + ": " + comment.body.replace(/\s+/g, " ").slice(0, 180));
    else lines.push("هنوز Comment دیگری ثبت نشده است.");
    const rows = [
      [{ text: "🔗 باز کردن پروژه در GitHub", url: issue.html_url }],
      [{ text: "➕ افزودن مسیر / ادامه پروژه", callback_data: "github-projects:continue:" + project.id }],
      [{ text: "🔎 بررسی دوباره وضعیت", callback_data: "github-projects:detail:" + project.id }],
      [{ text: "🗑 حذف از فهرست SYNORA", callback_data: "project:delete:" + project.id }],
      [{ text: "↩️ بازگشت به فهرست GitHub", callback_data: "github-projects:list" }]
    ];
    await telegramSendLongText(env, chatId, lines.join("\n"), "");
    await telegramSend(env, chatId, "مدیریت پروژه:", { inline_keyboard: rows });
    return;
  }
  if (data.startsWith("github-projects:continue:")) {
    const projectId = data.slice("github-projects:continue:".length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listed.projects || []).find(item => item.id === projectId && item.githubIssueNumber);
    if (!project) { await telegramSend(env, chatId, "پروژه پیدا نشد یا به این حساب تعلق ندارد."); return; }
    await fetchTelegramGitHubProjectIssue(env, project.githubIssueNumber);
    await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/select", "POST", { chatId, ownerId, continueNext: true });
    await telegramSend(env, chatId, "مسیر پروژه فعال شد: " + project.name + "\nدرخواست بعدی و فایل‌های پیوست‌شده به همین پروژه متصل می‌شوند و در همان Issue اصلی GitHub ثبت خواهند شد. حالا درخواستت را بفرست.");
    return;
  }
  if (data === "guardian:panel") {
    const [controlResult, runResult] = await Promise.all([
      stateRequest(env, "/guardian/auto-control"), stateRequest(env, "/guardian/auto-run")
    ]);
    const control = controlResult.control || { enabled: true };
    await telegramEdit(env, chatId, message.message_id, formatGuardianAutoStatus(control, runResult.latest), guardianControlKeyboard(control.enabled !== false));
    return;
  }
  if (data === "guardian:toggle") {
    const current = await stateRequest(env, "/guardian/auto-control");
    const enabled = current.control?.enabled === false;
    const saved = await stateRequest(env, "/guardian/auto-control", "POST", { enabled });
    const runResult = await stateRequest(env, "/guardian/auto-run");
    await telegramEdit(env, chatId, message.message_id, formatGuardianAutoStatus(saved.control, runResult.latest), guardianControlKeyboard(enabled));
    return;
  }
  if (data === "guardian:run") {
    await telegramSend(env, chatId, "🛡 در حال بررسی سلامت GitHub، Workspace و Workflowها...");
    try {
      const report = await runGuardianCheck(env, value => stateRequest(env, "/guardian", "POST", value));
      await telegramSendLongText(env, chatId, formatGuardianReport(report));
    } catch (error) {
      await telegramSend(env, chatId, "❌ بررسی Guardian انجام نشد. کد خطا: " + String(error?.code || "GUARDIAN_CHECK_FAILED").slice(0, 100), mainKeyboard());
    }
    return;
  }
  if (data === "commands:check") {
    const chatScope = { type: "chat", chat_id: String(chatId) };
    const checks = [];
    try {
      await telegramSetCommands(env, chatId);
      checks.push("ثبت فرمان‌ها: موفق");
    } catch (error) {
      checks.push("ثبت فرمان‌ها: ناموفق (" + String(error.message || "unknown").replace(/[^a-zA-Z0-9_ -]/g, "").slice(0, 90) + ")");
    }
    for (const scope of [chatScope, { type: "all_group_chats" }, { type: "default" }]) {
      try {
        const commands = await telegramGetCommands(env, scope);
        checks.push(scope.type + ": " + (commands.length ? commands.map(command => "/" + command).join("، ") : "فهرست خالی"));
      } catch (error) {
        checks.push(scope.type + ": خواندن ناموفق");
      }
    }
    await telegramSend(env, chatId, "گزارش بررسی فرمان‌های تلگرام در همین گروه:\n" + checks.join("\n"), mainKeyboard());
    return;
  }
  if (data === "commands:help") {
    await telegramSendLongText(env, chatId, buildCommandsHelp(), "");
    return;
  }
  if (data === "menu:models") {
    const lines = listProviders(env).map(item => "• " + item.label + " — " + (item.available ? "آماده" : item.mode === "planned" ? "در صف اتصال" : "نیازمند تنظیم"));
    await telegramEdit(env, chatId, message.message_id, "عامل‌های SYNORA:\n" + lines.join("\n") + "\n\nعامل آماده را انتخاب کن:", providerKeyboard(env));
    return;
  }
  if (data.startsWith("provider:")) {
    const selected = data.slice(9), info = listProviders(env).find(item => item.id === selected);
    if (!["manus", "gemini", "groq", "openrouter"].includes(selected) || !info?.available) { await telegramSend(env, chatId, "این عامل در حال حاضر آماده استفاده نیست."); return; }
    await stateRequest(env, "/settings/provider", "POST", { provider: selected, mode: "manual" });
    await telegramSend(env, chatId, "عامل فعال تغییر کرد: " + info.label + (selected === "manus" ? "\nManus برای ساخت پروژه و تولید خروجی انتخاب شده؛ پرسش‌های فنی همچنان خودکار به مدل متنی می‌روند." : "\nاین مدل ترجیح متنی است؛ درخواست‌های ساخت و تولید همچنان خودکار به عامل مناسب می‌روند."));
    return;
  }
  if (data === "project:new") {
    await stateRequest(env, "/projects/new", "POST", { chatId, ownerId, name: "پروژه جدید" });
    await telegramSend(env, chatId, "فضای کاری تازه ساخته شد. درخواست ساخت بعدی به‌صورت خودکار به این پروژه متصل می‌شود؛ سؤال‌های فنی همچنان به مدل متنی می‌روند.");
    return;
  }
  if (data === "project:list") {
    const result = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    if (!result.projects.length) { await telegramSend(env, chatId, "هنوز پروژه‌ای ثبت نشده است. با دکمه «پروژه جدید» شروع کن."); return; }
    const active = await stateRequest(env, "/projects/active?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const rows = result.projects.slice(0, 12).flatMap(project => [
      [{ text: (active.project?.id === project.id ? "● " : "") + project.name.slice(0, 34), callback_data: "project:select:" + project.id }],
      [{ text: "⚙️ مدیریت " + project.name.slice(0, 22), callback_data: "project:manage:" + project.id }],
      ...((project.taskId || project.provider) ? [[{ text: "▶️ ادامه همین پروژه", callback_data: "project:continue:" + project.id }]] : []),
      [{ text: "حذف", callback_data: "project:delete:" + project.id }]
    ]);
    rows.push([{ text: "بازگشت", callback_data: "menu:home" }]);
    await telegramSend(env, chatId, "برای ادامه، پروژه موردنظر را انتخاب کن:", { inline_keyboard: rows });
    return;
  }
  if (data === "jobs:list") {
    const result = await stateRequest(env, "/jobs?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const jobs = result.jobs || [];
    if (!jobs.length) { await telegramSend(env, chatId, "هنوز درخواستی ثبت نشده است."); return; }
    const labels = { received: "دریافت‌شده", dispatching: "در حال ارسال", running: "در حال اجرا", completed: "تکمیل‌شده", completed_with_warnings: "تکمیل با هشدار", completed_with_errors: "تکمیل با خطا", error: "ناموفق", waiting_review: "در صف بررسی", waiting: "منتظر پاسخ" };
    const lines = jobs.slice(0, 12).map((job, i) =>
      (i + 1) + ". " + String(job.text || "بدون متن").replace(/\s+/g, " ").slice(0, 90)
      + "\n   " + (labels[job.state] || job.state) + " · " + (job.provider || "خودکار")
      + "\n   شناسه پیگیری: " + String(job.id || "نامشخص")
      + (job.taskId ? "\n   شناسه Task مانوس: " + String(job.taskId) : ""));
    await telegramSendLongText(env, chatId, "۱۲ درخواست اخیر SYNORA:\nبرای گزارش کامل، /ledger و شناسه پیگیری را بفرست.\n\n" + lines.join("\n\n"), "");
    return;
  }
  if (data.startsWith("project:history:")) {
    const projectId = data.slice("project:history:".length);
    try { await sendProjectHistory(env, chatId, ownerId, projectId); }
    catch (error) { await telegramSend(env, chatId, "دریافت تاریخچه پروژه ناموفق بود: " + String(error?.code || "PROJECT_HISTORY_FAILED")); }
    return;
  }
  if (data.startsWith("project:manage:")) {
    const projectId = data.slice("project:manage:".length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listed.projects || []).find(item => item.id === projectId);
    if (!project) { await telegramSend(env, chatId, "پروژه پیدا نشد یا متعلق به این حساب نیست."); return; }
    await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/select", "POST", { chatId, ownerId, continueNext: false });
    await sendProjectManagement(env, chatId, project);
    return;
  }
  if (data.startsWith("project:pause:") || data.startsWith("project:resume:")) {
    const operation = data.startsWith("project:pause:") ? "pause" : "resume";
    const projectId = data.slice(("project:" + operation + ":").length);
    const result = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/lifecycle", "POST", { chatId, ownerId, operation });
    await telegramSend(env, chatId, operation === "pause"
      ? "⏸ پروژه در SYNORA متوقف شد. Task خارجی در Manus دست‌کاری نشده است."
      : "▶️ پروژه در SYNORA ازسرگرفته شد؛ اکنون می‌توانی ادامه درخواست را بفرستی.");
    await sendProjectStatus(env, chatId, result.project, false);
    return;
  }
  if (data.startsWith("project:latest:")) {
    const projectId = data.slice("project:latest:".length);
    try { await sendProjectLatest(env, chatId, ownerId, projectId); }
    catch (error) { await telegramSend(env, chatId, "دریافت آخرین خروجی ناموفق بود: " + String(error?.code || "PROJECT_LATEST_FAILED")); }
    return;
  }
  if (data.startsWith("project:github-unlink:")) {
    const projectId = data.slice("project:github-unlink:".length);
    const result = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/lifecycle", "POST", { chatId, ownerId, operation: "github_unbind" });
    await telegramSend(env, chatId, "پیوند GitHub از مشخصات پروژه برداشته شد؛ هیچ مخزن یا شاخه‌ای در GitHub تغییر نکرد.");
    await sendProjectManagement(env, chatId, result.project);
    return;
  }
  if (data.startsWith("project:rename:") || data.startsWith("project:description:") || data.startsWith("project:github:")) {
    const prefix = data.startsWith("project:rename:") ? "project:rename:" : data.startsWith("project:description:") ? "project:description:" : "project:github:";
    const projectId = data.slice(prefix.length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listed.projects || []).find(item => item.id === projectId);
    if (!project) { await telegramSend(env, chatId, "پروژه پیدا نشد."); return; }
    await stateRequest(env, "/projects/" + encodeURIComponent(project.id) + "/select", "POST", { chatId, ownerId, continueNext: false });
    const instruction = prefix === "project:rename:" ? "نام جدید را با این قالب بفرست:\n/project_rename نام جدید"
      : prefix === "project:description:" ? "توضیحات جدید را با این قالب بفرست:\n/project_description توضیحات پروژه"
      : "مخزن و شاخه را با این قالب بفرست:\n/project_link owner/repository branch";
    await telegramSend(env, chatId, instruction, {
      inline_keyboard: [[{ text: "↩️ بازگشت به مدیریت همین پروژه", callback_data: "project:manage:" + project.id }]]
    });
    return;
  }
  if (data.startsWith("project:continue:")) {
    const projectId = data.slice("project:continue:".length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const candidate = (listed.projects || []).find(item => item.id === projectId);
    if (!candidate) { await telegramSend(env, chatId, "پروژه پیدا نشد یا متعلق به این حساب نیست."); return; }
    if (candidate.lifecycleStatus === "paused") {
      await telegramSend(env, chatId, "این پروژه متوقف است؛ ابتدا از بخش مدیریت پروژه آن را ازسرگیری کن.");
      return;
    }
    const selected = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/select", "POST", {
      chatId, ownerId, continueNext: true
    });
    if (!selected.project?.taskId && !selected.project?.provider && !selected.project?.githubIssueNumber) {
      await telegramSend(env, chatId, "این پروژه هنوز عامل، نشست یا Issue متصل ندارد؛ ابتدا یک درخواست در همین پروژه اجرا کن.");
      return;
    }
    await telegramSend(env, chatId, "ادامه پروژه فعال شد: " + selected.project.name + "\nحالا درخواست بعدی‌ات را بفرست؛ SYNORA آن را به همان عامل و تاریخچه همین پروژه می‌فرستد.");
    return;
  }
  if (data.startsWith("project:select:")) {
    const projectId = data.slice(15);
    const selected = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/select", "POST", { chatId, ownerId, continueNext: false });
    await telegramSend(env, chatId, "پروژه انتخاب شد: " + selected.project.name + "\nبرای ادامه کار، دکمه «ادامه همین پروژه» را بزن. برای ساخت مستقل، از «پروژه جدید» استفاده کن.");
    return;
  }
  if (data.startsWith("project:delete:")) {
    const projectId = data.slice("project:delete:".length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listed.projects || []).find(item => item.id === projectId);
    if (!project) { await telegramSend(env, chatId, "پروژه پیدا نشد یا متعلق به این حساب نیست."); return; }
    await telegramSend(env, chatId, "پروژه «" + project.name.slice(0, 80) + "» از فهرست فعال SYNORA خارج شود؟\\nIssue اصلی GitHub بسته می‌شود؛ مخزن، فایل‌ها و Task حذف نمی‌شوند.", {
      inline_keyboard: [[{ text: "بله، حذف شود", callback_data: "project:delete-confirm:" + project.id }, { text: "انصراف", callback_data: "project:list" }]]
    });
    return;
  }
  if (data.startsWith("project:delete-confirm:")) {
    const projectId = data.slice("project:delete-confirm:".length);
    const listedAgain = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listedAgain.projects || []).find(item => item.id === projectId);
    if (!project) { await telegramSend(env, chatId, "پروژه پیدا نشد یا متعلق به این حساب نیست."); return; }
    if (project.githubIssueNumber) await closeTelegramProjectIssue(env, project.githubIssueNumber);
    const deleted = await stateRequest(env, "/projects/" + encodeURIComponent(projectId) + "/delete", "POST", { chatId, ownerId });
    await telegramSend(env, chatId, deleted.deleted ? "پروژه از فهرست فعال SYNORA خارج شد و Issue اصلی GitHub بسته شد. مخزن و فایل‌های پروژه حذف نشده‌اند." : "پروژه حذف نشد.");
    return;
  }
  if (data === "project:status") {
    const result = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    if (!result.projects?.length) { await telegramSend(env, chatId, "هنوز پروژه‌ای ثبت نشده است."); return; }
    const rows = result.projects.slice(0, 12).map(project => [{
      text: project.name.slice(0, 45) + (project.taskId ? " · دارای Task" : " · بدون Task"),
      callback_data: "project:status:" + project.id
    }]);
    rows.push([{ text: "بازگشت", callback_data: "menu:home" }]);
    await telegramSend(env, chatId, "وضعیت کدام پروژه را می‌خواهی ببینی؟", { inline_keyboard: rows });
    return;
  }
  if (data.startsWith("project:status:")) {
    const projectId = data.slice("project:status:".length);
    const listed = await stateRequest(env, "/projects?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = (listed.projects || []).find(item => item.id === projectId);
    if (!project) { await telegramSend(env, chatId, "این پروژه پیدا نشد یا به این حساب تعلق ندارد. فهرست پروژه‌ها را دوباره باز کن."); return; }
    await sendProjectStatus(env, chatId, project, false);
    return;
  }
  if (data === "project:active") {
    const result = await stateRequest(env, "/projects/active?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    if (!result.project) { await telegramSend(env, chatId, "پروژه فعالی وجود ندارد. ابتدا «پروژه جدید» را انتخاب کن."); return; }
    await sendProjectStatus(env, chatId, result.project, true);
    return;
  }
  if (data === "project:diagnostics") {
    const result = await stateRequest(env, "/projects/active?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = result.project;
    if (!project?.taskId) { await telegramSend(env, chatId, "برای پروژه فعال هنوز Task ثبت نشده است."); return; }
    const jobResult = project.lastJobId
      ? await stateRequest(env, "/jobs/" + encodeURIComponent(project.lastJobId)).catch(() => null)
      : null;
    const job = jobResult?.job || null;
    if (!job || job.taskId !== project.taskId) {
      await telegramSend(env, chatId, "برای این Task درخواست مشخصی جهت تطبیق گزارش پیدا نشد؛ گزارش قدیمی نمایش داده نشد تا خطاهای درخواست‌های دیگر با هم قاطی نشوند.");
      return;
    }
    const [detailResult, historyResult, webhookResult] = await Promise.allSettled([
      getManusTaskDetail(env, project.taskId),
      getManusTaskMessages(env, project.taskId, { order: "desc", limit: 100, verbose: true }),
      stateRequest(env, "/diagnostics/" + encodeURIComponent(project.taskId))
    ]);
    const detail = detailResult.status === "fulfilled" ? detailResult.value : null;
    const history = historyResult.status === "fulfilled" ? historyResult.value : null;
    const webhookEvents = webhookResult.status === "fulfilled" ? webhookResult.value.events || [] : [];
    const scoped = scopeDiagnosticsToJob(history?.messages || [], webhookEvents, job);
    const scopedHistory = { ...(history || {}), messages: scoped.messages };
    const lines = [
      "پروژه: " + String(project.name || "بدون نام").slice(0, 80),
      "درخواست مبنا: " + safeDiagnosticMessage(job.text || "نامشخص"),
      "Job ID: " + job.id,
      "ثبت درخواست: " + diagnosticTimestamp(job.createdAt),
      "Task ID: " + project.taskId,
      detail ? buildManusDiagnostics(detail, scopedHistory, scoped.webhookEvents) : "خواندن جزئیات Task ناموفق بود.",
      "مبنای تطبیق رویدادها: " + scoped.matchedBy + " · تعداد رویدادهای همین درخواست: " + scoped.messages.length,
      ...[["جزئیات", detailResult], ["تاریخچه", historyResult]].filter(([, result]) => result.status === "rejected").map(([label, result]) => {
        const error = result.reason || {};
        return label + " · خطا: " + String(error.code || error.message || "نامشخص").slice(0, 160)
          + (error.stage ? " · مرحله " + error.stage : "")
          + (error.status ? " · HTTP " + error.status : "")
          + (error.upstreamCode ? " · کد Manus " + error.upstreamCode : "")
          + (error.requestId ? " · Request ID " + error.requestId : "");
      })
    ];
    await telegramSendLongText(env, chatId, lines.join("\n\n"), "گزارش تشخیصی · ");
    return;
  }
  if (data === "project:messages") {
    const result = await stateRequest(env, "/projects/active?chatId=" + encodeURIComponent(chatId) + "&ownerId=" + encodeURIComponent(ownerId));
    const project = result.project;
    if (!project?.taskId) { await telegramSend(env, chatId, "برای پروژه فعال هنوز Task ثبت نشده است."); return; }
    try {
      const history = await getManusTaskMessages(env, project.taskId, { order: "desc", limit: 12 });
      const messages = (history.messages || []).slice(0, 10).reverse();
      const lines = messages.map(item => {
        const role = item.type === "assistant_message" ? "Manus" : item.type === "user_message" ? "درخواست" : (item.type || "پیام");
        const body = item.assistant_message?.content || item.user_message?.content || item.content || item.message?.content || "";
        return body ? role + ": " + String(body).slice(0, 900) : "";
      }).filter(Boolean);
      await telegramSend(env, chatId, lines.length ? "آخرین پیام‌های Task:\n\n" + lines.join("\n\n").slice(0, 3500) : "در تاریخچه این Task پیام متنی قابل نمایش پیدا نشد.");
    } catch (error) {
      await telegramSend(env, chatId, "خواندن تاریخچه Manus ناموفق بود: " + String(error?.message || "خطای نامشخص").slice(0, 300));
    }
    return;
  }
  if (data === "bridge:help") {
    await telegramSend(env, chatId, "برای استفاده از پل گیت‌هاب، ابتدای درخواست بنویس:\nپل گیت‌هاب: توضیح کاری که باید از مسیر GitHub پیگیری شود\nاین مسیر فقط با درخواست صریح فعال می‌شود.");
  }
}


async function deliverRecoveredManusTask(env, job, taskId, detail) {
  const task = detail?.task || detail?.task_detail || detail || {};
  const status = String(task.status || task.agent_status || "").toLowerCase();
  const history = await getManusTaskMessages(env, taskId, { order: "desc", limit: 100 }).catch(() => ({ messages: [] }));
  const messages = Array.isArray(history.messages) ? history.messages : [];
  const assistantMessages = messages.filter(item => item?.type === "assistant_message");
  const resultMessage = assistantMessages.find(item => item.assistant_message?.delivery_kind === "result")
    || assistantMessages.find(item => String(item.assistant_message?.content || item.content || item.message?.content || "").trim());
  const message = String(task.message || task.result || resultMessage?.assistant_message?.content || resultMessage?.content || resultMessage?.message?.content || job.resultMessage || "").trim();
  const sourceAttachments = collectManusAttachments(task.attachments, messages, requestExpectsArtifact(job.text));
  const { eventId, deliveryBase } = manusDeliveryIdentity(taskId, task);

  if (status === "waiting" || status === "pending_user_input" || task.stop_reason === "ask") {
    const question = message || "Manus برای ادامهٔ کار به پاسخ شما نیاز دارد.";
    const options = Array.isArray(task.question_expectation?.options) ? task.question_expectation.options : [];
    await setExecutionStep(env, job.id, "execute", "waiting", "Manus برای ادامه به پاسخ کاربر نیاز دارد.");
    await stateRequest(env, "/jobs/" + job.id + "/waiting", "POST", { message: question, options, provider: "manus" });
    await telegramSend(env, job.chatId, [question, options.length ? "گزینه‌ها:\n" + options.map((item, i) => (i + 1) + ". " + String(item)).join("\n") : "", formatProviderAttribution("manus")].filter(Boolean).join("\n\n"));
    return { state: "waiting", eventId };
  }

  if (["running", "queued", "pending", "in_progress"].includes(status)) {
    await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", { action: "running", detail: "Existing Manus task remains active: " + status });
    return { state: "running", eventId };
  }

  await setExecutionStep(env, job.id, "execute", "completed", "Manus اجرای Task را متوقف و نتیجه را آماده کرده است.");
  await setExecutionStep(env, job.id, "verify", "running", "در حال بررسی متن و فایل‌های خروجی.");
  let committedAttachments = [];
  let artifactError = null;
  if (sourceAttachments.length) {
    try {
      committedAttachments = await saveManusAttachmentsToGitHub(
        env, taskId, sourceAttachments, MANUS_ARCHIVE_PREVIEW_BRANCH
      );
    } catch (error) {
      artifactError = error.code || "GITHUB_ARTIFACT_DELIVERY_FAILED";
    }
  }

  const expectsArtifact = requestExpectsArtifact(job.text);
  const preDeliveryQuality = evaluateExecutionQuality({
    request: job.text,
    resultText: message,
    expectsArtifact,
    deliveryRequired: false,
    artifacts: sourceAttachments.map((file, index) => ({
      fileName: file.file_name || file.filename || "output",
      validation: committedAttachments[index]?.verification || null,
      archived: committedAttachments[index]?.verification?.githubIntegrity === true
        && Boolean(committedAttachments[index]?.verification?.sha256),
      delivered: true
    })),
    archiveError: artifactError,
    archiveVerified: sourceAttachments.length > 0
      && committedAttachments.length === sourceAttachments.length
      && committedAttachments.every(item => item.verification?.githubIntegrity === true),
    receivedArtifactCount: sourceAttachments.length
  });
  await stateRequest(env, "/jobs/" + job.id + "/preverification", "POST", preDeliveryQuality);

  if (preDeliveryQuality.status === "passed" && job.selfCorrection?.status === "requested") {
    await stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
      action: "resolved", quality: preDeliveryQuality
    });
  }

  if (preDeliveryQuality.status !== "passed") {
    const correctionAttempts = Number(job.selfCorrection?.attempts || 0);
    try {
      const correction = await requestSelfCorrection({
        request: job.text,
        taskId,
        report: preDeliveryQuality,
        attempts: correctionAttempts,
        claimCorrection: () => stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
          action: "claim", quality: preDeliveryQuality
        }),
        sendCorrection: (existingTaskId, prompt) => sendManusTaskMessage(env, existingTaskId, prompt),
        markRequested: detail => stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
          action: "requested", detail
        }),
        markReview: detail => stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
          action: "review", detail
        })
      });
      if (correction.requested) {
        await setExecutionStep(env, job.id, "execute", "running",
          "خروجی بازیابی‌شده از کنترل کیفیت عبور نکرد؛ درخواست اصلاح به همان Task ارسال شد.");
        return { state: "correction_requested", eventId };
      }
      const detail = correctionAttempts >= MAX_SELF_CORRECTION_ATTEMPTS
        ? "حداکثر دفعات اصلاح انجام شد؛ خروجی بازیابی‌شده همچنان از دروازه کیفیت عبور نکرد."
        : "اصلاح خودکار در مسیر بازیابی آغاز نشد؛ بررسی دستی لازم است: " + String(correction.reason || "unknown");
      await stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
        action: "review", detail
      }).catch(() => {});
      await setExecutionStep(env, job.id, "verify", "blocked", detail);
      return { state: "review", eventId };
    } catch (error) {
      const detail = String(error?.code || error?.message || "MANUS_CORRECTION_SEND_FAILED")
        .replace(/[\r\n]+/g, " ").slice(0, 220);
      await stateRequest(env, "/jobs/" + job.id + "/correction", "POST", {
        action: "review", detail
      }).catch(() => {});
      await setExecutionStep(env, job.id, "verify", "blocked",
        "ارسال اصلاح در مسیر بازیابی تأیید نشد؛ بررسی دستی لازم است: " + detail);
      return { state: "review", eventId };
    }
  }

  await stateRequest(env, "/jobs/" + job.id + "/completion", "POST", {
    eventId, message: message || "Manus اجرای Task را متوقف کرده است؛ متن نتیجهٔ قابل بازیابی دریافت نشد.",
    provider: "manus", model: null,
    attachments: committedAttachments.length ? committedAttachments : sourceAttachments
  });

  // Deliver the final Manus response by replacing the progress message after verification.
  const delivered = new Set();
  const failures = [];
  for (let i = 0; i < sourceAttachments.slice(0, 10).length; i++) {
    try {
      const delivery = await deliverTelegramOnce(env, deliveryBase + ":file:" + i, () =>
        telegramSendManusDocument(env, job.chatId, sourceAttachments[i]));
      const sent = delivery.result;
      if (sent?.validation?.ok || (delivery.duplicate && delivery.state === "done")) delivered.add(i);
      else failures.push({ fileName: sourceAttachments[i].file_name || sourceAttachments[i].filename || "output", reason: "artifact_validation_not_confirmed" });
    } catch (error) {
      failures.push({ fileName: sourceAttachments[i].file_name || sourceAttachments[i].filename || "output", reason: String(error?.code || error?.message || "telegram_delivery_failed").slice(0, 160) });
    }
  }
  const archiveVerified = sourceAttachments.length > 0 && committedAttachments.length === sourceAttachments.length
    && committedAttachments.every(item => item.verification?.githubIntegrity === true);
  const telegramDelivered = delivered.size;
  const warnings = [];
  if (sourceAttachments.length && telegramDelivered !== sourceAttachments.length) warnings.push("تحویل همهٔ فایل‌ها به تلگرام تأیید نشد.");
  if (sourceAttachments.length && !archiveVerified) warnings.push("یکپارچگی آرشیو GitHub تأیید نشد.");
  if (!message && !sourceAttachments.length) warnings.push("متن یا فایل خروجی قابل بازیابی نبود.");
  let qualityStatus = !message && !sourceAttachments.length ? "failed" : warnings.length ? "warning" : "passed";
  if (qualityStatus !== "failed" && archiveVerified && sourceAttachments.length && job.projectId) {
    try {
      const selectedSources = selectFinalManusAttachments(sourceAttachments);
      const committedBySource = new Map(committedAttachments.map(item => [String(item.sourceUrl || ""), item]));
      const selectedCommitted = selectedSources.map(item => committedBySource.get(String(item.url || ""))).filter(Boolean);
      await persistManusWorkspaceArtifacts(env, job, taskId, selectedCommitted);
    } catch (error) {
      warnings.push("ثبت خروجی بازیابی‌شده در synora-workspace انجام نشد: "
        + String(error?.code || error?.message || "WORKSPACE_WRITEBACK_FAILED").slice(0, 180));
      qualityStatus = "warning";
    }
  }
  const coordinatorTasks = job.plan?.execution?.coordinator?.tasks || [];
  const coordinatorUpdate = async (taskId, status, detailText) => {
    const current = coordinatorTasks.find(item => item.id === taskId);
    if (!current || ["completed", "blocked", "skipped"].includes(current.status)) return;
    try {
      if (current.status === "planned" && status !== "running" && status !== "skipped") {
        await stateRequest(env, "/jobs/" + job.id + "/coordinator", "POST", {
          taskId, status: "running", detail: "بازیابی مرحله آغاز شد."
        });
      }
      await stateRequest(env, "/jobs/" + job.id + "/coordinator", "POST", {
        taskId, status, detail: detailText
      });
    } catch {
      // Recovery and delivery continue even when optional coordinator state is inconsistent.
    }
  };
  const coordinatorIntent = job.plan?.execution?.coordinator?.intent || "conversation";
  if (coordinatorIntent === "conversation" || coordinatorIntent === "knowledge") {
    await coordinatorUpdate("analyze", "completed", "درخواست توسط SYNORA تحلیل شد.");
    await coordinatorUpdate("respond", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "پاسخ قابل تأیید از Manus بازیابی نشد." : "پاسخ Manus از Task قبلی بازیابی شد.");
    const reviewTask = coordinatorTasks.find(item => item.id === "independent_review");
    if (reviewTask && !["completed", "blocked", "skipped"].includes(reviewTask.status)) {
      await coordinatorUpdate("independent_review", "skipped",
        "در بازیابی این مسیر، بازبین مستقل جداگانه اجرا نشده است.");
    }
    await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "اعتبارسنجی نتیجه بازیابی‌شده ناموفق بود." : "کنترل کیفیت نتیجه بازیابی‌شده انجام شد.");
  } else if (coordinatorIntent === "media.create") {
    await coordinatorUpdate("generate", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "تولید رسانه بازیابی‌شده قابل تأیید نیست." : "خروجی رسانه از Task قبلی بازیابی شد.");
    await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "اعتبارسنجی فایل رسانه ناموفق بود." : "فایل رسانه بازیابی‌شده بررسی شد.");
  } else if (coordinatorIntent === "research") {
    await coordinatorUpdate("research", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "شواهد بازیابی‌شده قابل تأیید نیستند." : "شواهد از Task قبلی بازیابی شدند.");
    await coordinatorUpdate("synthesize", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "ترکیب یافته‌ها ناموفق بود." : "یافته‌های بازیابی‌شده ترکیب شدند.");
    await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "اعتبارسنجی پژوهش ناموفق بود." : "پوشش و کیفیت پژوهش بررسی شد.");
  } else {
    await coordinatorUpdate("implement", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "خروجی بازیابی‌شده قابل تأیید نیست." : "خروجی اجرا از Task قبلی بازیابی شد.");
    await coordinatorUpdate("verify", qualityStatus === "failed" ? "blocked" : "completed",
      qualityStatus === "failed" ? "اعتبارسنجی خروجی ناموفق بود." : "کنترل کیفیت خروجی بازیابی‌شده انجام شد.");
  }
  await setExecutionStep(env, job.id, "verify",
    qualityStatus === "failed" ? "blocked" : "completed",
    qualityStatus === "passed" ? "خروجی بررسی شد و کنترل‌های موجود موفق بودند."
      : warnings.join(" ") || "نتیجه متنی دریافت شد؛ فایل مورد انتظار تأیید نشد.");
  await setExecutionStep(env, job.id, "deliver", "running", "در حال ارسال نتیجه و فایل‌های تأییدشده به تلگرام.");
  if (warnings.length) {
    await deliverTelegramOnce(env, deliveryBase + ":warning", () =>
      telegramSend(env, job.chatId, "⚠️ بازیابی نتیجه انجام شد، اما نیازمند توجه است:\n" + warnings.join("\n")));
  }
  if (message) {
    await deliverJobTextOnce(env, job.id, job.chatId, deliveryBase + ":message",
      message + "\n\n" + formatProviderAttribution("manus"));
  }
  await coordinatorUpdate("deliver", (failures.length || qualityStatus === "failed") ? "blocked" : "completed",
    failures.length ? "تحویل یک یا چند فایل تأیید نشد."
      : qualityStatus === "failed" ? "نتیجه از کنترل کیفیت عبور نکرد و تحویل نهایی متوقف شد."
        : "نتیجه بازیابی‌شده به تلگرام تحویل داده شد.");
  await setExecutionStep(env, job.id, "deliver",
    (failures.length || qualityStatus === "failed") ? "blocked" : "completed",
    failures.length
      ? "تحویل یک یا چند فایل تأیید نشد؛ جزئیات در گزارش کنترل کیفیت ثبت شده است."
      : "متن و فایل‌های نتیجه با موفقیت به تلگرام تحویل شدند.");
  // Recovery also commits terminal quality only after all idempotent deliveries.
  await stateRequest(env, "/jobs/" + job.id + "/verification", "POST", {
    status: qualityStatus, checkedAt: Date.now(), expectedArtifacts: requestExpectsArtifact(job.text),
    receivedArtifacts: sourceAttachments.length,
    validatedArtifacts: committedAttachments.filter(item => item.verification?.ok).length,
    archiveVerified, telegramDelivered, artifactError: null,
    deliveryFailures: failures.slice(0, 10), warnings
  });
  const workspaceWritebackPending = warnings.some(item => item.includes("synora-workspace"));
  return { state: workspaceWritebackPending ? "writeback_pending" : qualityStatus, eventId };
}

async function runSafeRecovery(env, targetJobId = "") {
  if (!env.TELEGRAM_ALLOWED_CHAT_ID || !env.TELEGRAM_OWNER_USER_ID || !env.TELEGRAM_BOT_TOKEN) return;
  const query = "?chatId=" + encodeURIComponent(env.TELEGRAM_ALLOWED_CHAT_ID) + "&ownerId=" + encodeURIComponent(env.TELEGRAM_OWNER_USER_ID);
  const { jobs = [] } = targetJobId
    ? { jobs: [{ id: targetJobId }] }
    : await stateRequest(env, "/jobs/stale" + query);
  let attempted = 0;
  for (const candidate of jobs.slice(0, 10)) {
    const claim = await stateRequest(env, "/jobs/" + candidate.id + "/recovery", "POST", {
      action: "claim", force: Boolean(targetJobId)
    });
    if (!claim.acquired) continue;
    attempted++;
    const job = claim.job;
    try {
      const workspacePending = job.recoveryStatus === "writeback_pending"
        || (job.quality?.status === "warning"
          && Array.isArray(job.quality?.warnings)
          && job.quality.warnings.some(item => String(item).includes("synora-workspace"))
          && Array.isArray(job.attachments) && job.attachments.length > 0);
      if (workspacePending) {
        try {
          const archived = await listManusTaskArtifactsFromGitHub(env, job.taskId, MANUS_ARCHIVE_PREVIEW_BRANCH);
          if (!archived.length) throw new Error("MANUS_ARCHIVED_ARTIFACTS_NOT_FOUND");
          const qualityArtifacts = Array.isArray(job.quality?.artifacts) ? job.quality.artifacts : [];
          const archivedFiles = archived.filter(file => /^[0-9a-f]{40}$/i.test(String(file.githubBlobSha || "")));
          if (!archivedFiles.length) throw new Error("MANUS_ARCHIVED_ARTIFACT_BLOBS_MISSING");
          const pendingTelegramFiles = archivedFiles.filter(file => {
            const report = qualityArtifacts.find(item => String(item.fileName || "") === String(file.file_name || ""));
            return !report || report.delivered !== true;
          });
          for (let index = 0; index < pendingTelegramFiles.length; index++) {
            const attachment = pendingTelegramFiles[index];
            const name = String(attachment.file_name || "output");
            const delivery = await deliverTelegramOnce(env,
              "manus-recovery:" + job.id + ":telegram:" + attachment.githubBlobSha,
              () => telegramSendManusDocument(env, job.chatId, attachment));
            if (!delivery.duplicate && !delivery.result?.validation?.ok) {
              throw new Error("TELEGRAM_RECOVERY_DELIVERY_UNVERIFIED_" + name);
            }
          }
          const previousQuality = job.quality || {};
          const updatedArtifacts = qualityArtifacts.map(item => ({
            ...item,
            ...(archivedFiles.some(file => String(file.file_name || "") === String(item.fileName || ""))
              ? { delivered: true, deliveryFailure: null } : {})
          }));
          const remainingWarnings = (Array.isArray(previousQuality.warnings) ? previousQuality.warnings : [])
            .filter(item => !String(item).includes("تحویل همهٔ فایل‌ها به تلگرام"));
          await stateRequest(env, "/jobs/" + job.id + "/verification", "POST", {
            ...previousQuality, artifacts: updatedArtifacts,
            status: remainingWarnings.length ? "warning" : "passed",
            checkedAt: Date.now(), telegramDelivered: updatedArtifacts.filter(item => item.delivered === true).length,
            warnings: remainingWarnings
          });
          // Telegram delivery is recovered independently from workspace write-back.
          // Keep the job pending if GitHub project registration still needs repair.
          await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
            action: "writeback_pending",
            detail: "Archived Manus artifacts were re-delivered to Telegram from verified GitHub blobs; workspace registration remains pending."
          });
          if (String(job.projectId || "") !== "smart-calculator") {
            await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
              action: "writeback_pending",
              detail: "Telegram delivery completed; explicit destination experiments/smart-calculator does not match the stored project mapping. Workspace write-back was withheld to avoid writing into the wrong project."
            });
          } else {
            try {
              const saved = await persistManusWorkspaceArtifacts(env, job, job.taskId, job.attachments || []);
              if (saved?.written) {
                await stateRequest(env, "/jobs/" + job.id + "/verification", "POST", {
                  ...(job.quality || {}), artifacts: updatedArtifacts,
                  status: remainingWarnings.length ? "warning" : "passed",
                  checkedAt: Date.now(), telegramDelivered: updatedArtifacts.filter(item => item.delivered === true).length,
                  warnings: remainingWarnings,
                  workspaceWriteback: { status: "completed", branch: "synora-workspace",
                    projectPath: saved.project_path, commit: saved.commit }
                });
                await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
                  action: "completed", detail: "Telegram artifact delivery and Workspace write-back completed. Commit " + saved.commit
                });
                await telegramSend(env, job.chatId,
                  "✅ فایل‌های خروجی Manus به تلگرام تحویل داده شدند و ثبت GitHub نیز کامل شد.\\nCommit: https://github.com/saeidsalimibh38-prog/SYNORA/commit/" + saved.commit);
              }
            } catch (writebackError) {
              const writebackDetail = String(writebackError?.code || writebackError?.message || "WORKSPACE_WRITEBACK_FAILED").replace(/[\\r\\n]+/g, " ").slice(0, 180);
              await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
                action: "writeback_pending", detail: "Telegram delivery completed; workspace write-back still pending: " + writebackDetail
              });
            }
          }
        } catch (error) {
          const detail = String(error?.code || error?.message || "TELEGRAM_ARTIFACT_RECOVERY_FAILED").replace(/[\\r\\n]+/g, " ").slice(0, 220);
          const exhausted = Number(job.recoveryAttempts || 0) >= 5;
          await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
            action: exhausted ? "review" : "writeback_pending",
            detail: exhausted ? "Telegram artifact delivery recovery reached five safe attempts and needs review: " + detail : detail
          });
          if (exhausted) await telegramSend(env, job.chatId,
            "⚠️ بازیابی تحویل فایل‌ها پس از پنج تلاش متوقف شد تا ارسال تکراری رخ ندهد. Manus دوباره اجرا نشده است. علت آخر: " + detail);
        }
        continue;
      }
      if (!env.MANUS_API_KEY) {
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
          action: "review", detail: "Manus credential unavailable; no provider request was attempted."
        });
        continue;
      }
      if (!job.taskId) {
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", { action: "review", detail: "No stored Task ID; dispatch outcome is ambiguous and automatic resubmission is unsafe." });
        await telegramSend(env, job.chatId, "⚠️ یک درخواست نیمه‌تمام پیدا شد، اما شناسهٔ Task ثبت نشده است. برای جلوگیری از اجرای تکراری، آن را خودکار دوباره ارسال نکردم. لطفاً با /status و شناسهٔ درخواست پیگیری کن.");
        continue;
      }
      const detail = await getManusTaskDetail(env, job.taskId);
      const task = detail?.task || detail?.task_detail || {};
      const status = String(task.status || task.agent_status || "").toLowerCase();
      if (["running", "pending", "queued", "in_progress"].includes(status)) {
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", { action: "running", detail: "The existing Manus task is still active: " + status });
      } else if (["waiting", "pending_user_input"].includes(status) || task.stop_reason === "ask") {
        const result = await deliverRecoveredManusTask(env, job, job.taskId, detail);
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", { action: "waiting", detail: "Existing Manus task is waiting for user input." });
      } else if (["stopped", "completed", "complete", "failed", "error"].includes(status)) {
        const result = await deliverRecoveredManusTask(env, job, job.taskId, detail);
        const recoveryAction = result.state === "waiting" ? "waiting"
          : result.state === "correction_requested" ? "running"
            : result.state === "review" ? "review"
              : result.state === "writeback_pending" ? "writeback_pending" : "completed";
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
          action: recoveryAction,
          detail: result.state === "waiting" ? "Existing Manus task is waiting for user input."
            : result.state === "correction_requested" ? "Same-task self-correction was requested; waiting for Manus to resume."
              : result.state === "review" ? "Recovered result failed quality checks and requires review."
                : result.state === "writeback_pending" ? "Verified output retained; workspace write-back will retry without rerunning Manus."
                  : "Recovered final result from the existing Manus task."
        });
      } else {
        await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", { action: "review", detail: status ? "Unrecognized Manus task status requires review: " + status : "Manus task status unavailable." });
        await telegramSend(env, job.chatId, "⚠️ SYNORA وضعیت Task قبلی را تشخیص نداد و برای جلوگیری از اجرای تکراری آن را به بررسی دستی سپرد. وضعیت Manus: " + (status || "نامشخص"));
      }
    } catch (error) {
      // A timeout may happen after Manus/GitHub/Telegram has already accepted a side effect.
      // Do not release the lease and retry blindly: that could duplicate a delivered result.
      const detail = String(error?.code || error?.message || "recovery_failed").replace(/[\r\n]+/g, " ").slice(0, 240);
      await stateRequest(env, "/jobs/" + job.id + "/recovery", "POST", {
        action: "review",
        detail: "Recovery stopped safely after an uncertain result; manual review required: " + detail
      }).catch(() => {});
      await telegramSend(env, job.chatId,
        "⚠️ بازیابی یک درخواست با خطای نامطمئن متوقف شد. برای جلوگیری از ارسال تکراری، SYNORA آن را خودکار دوباره اجرا نمی‌کند؛ بررسی دستی لازم است.").catch(() => {});
    }
  }
  return attempted;
}

async function runScheduledGuardian(env) {
  const attemptedAt = Date.now();
  const record = async value => {
    if (env.HUB_STATE) await stateRequest(env, "/guardian/auto-run", "POST", { attemptedAt, ...value });
  };
  if (env.HUB_STATE) {
    try {
      const control = await stateRequest(env, "/guardian/auto-control");
      if (control.control?.enabled === false) {
        await record({ status: "skipped", errorCode: "GUARDIAN_AUTO_DISABLED", deliveryStatus: "not_attempted" });
        return;
      }
    } catch {
      await record({ status: "failed", errorCode: "GUARDIAN_CONTROL_READ_FAILED", deliveryStatus: "not_attempted" }).catch(() => {});
      return;
    }
  }
  const missing = ["HUB_STATE", "GITHUB_ACTIONS_TOKEN", "TELEGRAM_BOT_TOKEN", "TELEGRAM_ALLOWED_CHAT_ID"]
    .filter(key => !env[key]);
  if (missing.length) {
    await record({ status: "skipped", errorCode: "MISSING_ENV_" + missing.join("_"), deliveryStatus: "not_attempted" }).catch(() => {});
    return;
  }
  try {
    const previous = await stateRequest(env, "/guardian");
    const checkedAt = Number(previous.report?.checkedAt || 0);
    if (checkedAt && Date.now() - checkedAt < 15 * 60 * 1000) {
      await record({ status: "skipped", errorCode: "CHECK_INTERVAL_NOT_REACHED", deliveryStatus: "not_attempted" });
      return;
    }
    await record({ status: "running", deliveryStatus: "not_attempted" });
    let monitorResult = null;
    const report = await runGuardianCheck(env, async value => {
      monitorResult = await stateRequest(env, "/guardian/monitor", "POST", value);
    });
    const notification = monitorResult?.notification || null;
    let deliveryStatus = "not_required";
    let deliveryError = null;
    if (notification) {
      const prefix = notification === "degraded"
        ? "🚨 هشدار خودکار Guardian — SYNORA\nیک مشکل تازه شناسایی شد.\n\n"
        : "✅ بازیابی Guardian — SYNORA\nوضعیت بررسی‌شده دوباره سالم است.\n\n";
      const message = prefix + formatGuardianReport(report);
      const deliveryKey = "guardian-alert:" + report.checkedAt + ":" + notification;
      try {
        const delivery = await deliverTelegramOnce(env, deliveryKey, () =>
          telegramSend(env, env.TELEGRAM_ALLOWED_CHAT_ID, message, null)
        );
        deliveryStatus = delivery.duplicate ? "already_delivered" : "sent";
      } catch (error) {
        deliveryStatus = "failed";
        deliveryError = String(error?.code || error?.message || "TELEGRAM_DELIVERY_FAILED").slice(0, 120);
      }
    }
    await record({ status: "completed", reportStatus: report.status, checkedAt: report.checkedAt, notification, deliveryStatus, errorCode: deliveryError });
  } catch (error) {
    await record({ status: "failed", deliveryStatus: "not_attempted", errorCode: String(error?.code || error?.message || "GUARDIAN_SCHEDULED_RUN_FAILED").slice(0, 120) }).catch(() => {});
  }
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runSafeRecovery(env).catch(() => {}));
    ctx.waitUntil(runScheduledGuardian(env).catch(() => {}));
    // The dedicated Preview namespace contains only Hub jobs. Enumerate the
    // single configured owner rather than introducing a cross-tenant registry.
    if (env.HUB_JOBS && env.TELEGRAM_OWNER_USER_ID && env.MANUS_API_KEY && env.TELEGRAM_BOT_TOKEN) {
      const scheduler = createHubPollScheduler({
        listOwners: async () => [String(env.TELEGRAM_OWNER_USER_ID)],
        createRuntimeForOwner: async ownerId => createHubRuntime(env, ownerId),
        onResult: async ({ job, runtime }) => {
          if (job?.status !== "succeeded") return;
          await deliverHubJob({
            job,
            jobs: runtime.jobs,
            sendText: (chatId, text) => telegramSendLongText(env, chatId, text),
            sendArtifact: (chatId, attachment) => telegramSendManusDocument(env, chatId, attachment)
          });
        }
      });
      ctx.waitUntil(scheduler.run().catch(() => {}));
    }
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/guardian/preview-test") {
      if (url.hostname !== "synora-telegram-hub-preview.saeidsalimissb76.workers.dev") {
        return json({ ok: false, error: "not_found" }, 404);
      }
      if (!env.TELEGRAM_BOT_TOKEN || !env.GUARDIAN_PREVIEW_TEST_SECRET || !env.TELEGRAM_ALLOWED_CHAT_ID || !env.HUB_STATE) {
        return json({ ok: false, error: "preview_test_not_configured" }, 503);
      }
      if (request.method === "GET") {
        const testId = crypto.randomUUID();
        const page = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SYNORA Preview Guardian Test</title><body style="font:16px sans-serif;max-width:560px;margin:40px auto;padding:20px;line-height:1.9"><h2>آزمون امن Guardian در Preview</h2><p>این فرم فقط یک پیام آزمایشی مشخص را از Worker آزمایشی به گفت‌وگوی مجاز SYNORA می‌فرستد. وبهوک تلگرام، تنظیمات Production و وضعیت پایش خودکار تغییر نمی‌کنند.</p><form method="post" action="/guardian/preview-test"><input type="hidden" name="test_id" value="${testId}"><label>رمز مستقل آزمون Guardian برای Preview<input name="secret" type="password" minlength="32" maxlength="256" required autocomplete="off" style="display:block;width:100%;padding:12px;margin:10px 0;box-sizing:border-box"></label><button type="submit" style="padding:12px 20px">ارسال یک پیام آزمایشی</button></form><p style="font-size:13px;color:#666">کلید فقط از طریق HTTPS به همین Worker ارسال و برای احراز هویت بررسی می‌شود؛ در صفحه یا پاسخ نمایش داده نمی‌شود.</p></body></html>`;
        return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
      }
      if (request.method === "POST") {
        let form;
        try { form = await request.formData(); } catch { return json({ ok: false, error: "invalid_form" }, 400); }
        const supplied = String(form.get("secret") || "");
        const testId = String(form.get("test_id") || "");
        if (!constantTimeEqual(supplied, env.GUARDIAN_PREVIEW_TEST_SECRET)) return json({ ok: false, error: "unauthorized" }, 401);
        if (!/^[0-9a-f-]{36}$/i.test(testId)) return json({ ok: false, error: "invalid_test_id" }, 400);
        const message = [
          "🧪 آزمون دستی Guardian — SYNORA Preview",
          "اتصال Worker آزمایشی به تلگرام در حال بررسی است.",
          "زمان ارسال: " + new Date().toISOString(),
          "این پیام فقط تحویل تلگرام از Preview را می‌سنجد؛ اجرای Cron و سلامت Production را تأیید نمی‌کند."
        ].join("\n");
        try {
          const delivery = await deliverTelegramOnce(env, "guardian-preview-manual-test:" + testId, () =>
            telegramSend(env, env.TELEGRAM_ALLOWED_CHAT_ID, message, null)
          );
          return json({ ok: true, delivery: delivery.duplicate ? "already_delivered" : "sent", message_id: delivery.receipt?.messageId || null });
        } catch (error) {
          return json({ ok: false, error: String(error?.code || error?.message || "preview_test_delivery_failed").slice(0, 120) }, 502);
        }
      }
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }
    if (url.pathname === "/setup/manus") {
      const required = ["MANUS_API_KEY", "TELEGRAM_WEBHOOK_SECRET"];
      if (required.some(key => !env[key])) return json({ ok: false, error: "not_configured" }, 503);
      if (request.method === "GET") {
        const page = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SYNORA Manus Setup</title><body style="font:16px sans-serif;max-width:560px;margin:40px auto;padding:20px;line-height:1.8"><h2>اتصال نتیجه Manus به تلگرام</h2><p>برای ثبت امن Webhook، مقدار <b>TELEGRAM_WEBHOOK_SECRET</b> ذخیره‌شده در Cloudflare را وارد کن. این مقدار فقط برای تأیید مالکیت همین Worker استفاده می‌شود و در گفتگو نمایش داده نمی‌شود.</p><form method="post" action="/setup/manus"><label>Webhook Secret <input name="secret" type="password" minlength="32" maxlength="256" required autocomplete="off" style="display:block;width:100%;padding:12px;margin:10px 0"></label><button type="submit" style="padding:12px 20px">اتصال Manus به تلگرام</button></form></body></html>`;
        return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff" } });
      }
      if (request.method === "POST") {
        if (request.headers.get("origin") !== url.origin) return json({ ok: false, error: "invalid_origin" }, 403);
        const form = await request.formData();
        const supplied = String(form.get("secret") || "");
        if (!constantTimeEqual(supplied, env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "unauthorized" }, 401);
        try {
          const result = await registerManusWebhook(env, url.origin + "/manus/webhook");
          return json({ ok: true, webhook_registered: true, ...result });
        } catch (error) {
          return json({
            ok: false,
            error: "manus_webhook_registration_failed",
            stage: error?.stage || "network",
            upstream_status: Number.isInteger(error?.upstream_status) ? error.upstream_status : null,
            upstream_code: error?.upstream_code || null,
            upstream_message: error?.upstream_message || null,
            upstream_ok: typeof error?.upstream_ok === "boolean" ? error.upstream_ok : null,
            upstream_data_type: error?.upstream_data_type || null,
            upstream_keys: error?.upstream_keys || null
          }, 502);
        }
      }
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }
    if (url.pathname === "/setup/telegram") {
      const required = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET"];
      if (required.some(key => !env[key])) return json({ ok: false, error: "not_configured" }, 503);
      if (request.method === "GET") {
        const page = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SYNORA Telegram Setup</title><body style="font:16px sans-serif;max-width:560px;margin:40px auto;padding:20px;line-height:1.8"><h2>اتصال ربات تلگرام SYNORA</h2><p>برای ثبت Webhook، مقدار <b>TELEGRAM_WEBHOOK_SECRET</b> را که در Cloudflare ذخیره کرده‌ای وارد کن. این مقدار فقط در همین صفحه ارسال می‌شود و در گفتگو نمایش داده نمی‌شود.</p><form method="post" action="/setup/telegram"><label>Webhook Secret <input name="secret" type="password" minlength="32" maxlength="256" required autocomplete="off" style="display:block;width:100%;padding:12px;margin:10px 0"></label><button type="submit" style="padding:12px 20px">ثبت امن Webhook</button></form></body></html>`;
        return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff" } });
      }
      if (request.method === "POST") {
        if (request.headers.get("origin") !== url.origin) return json({ ok: false, error: "invalid_origin" }, 403);
        const form = await request.formData();
        const supplied = String(form.get("secret") || "");
        if (!constantTimeEqual(supplied, env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "unauthorized" }, 401);
        const telegramResponse = await fetch("https://api.telegram.org/bot" + env.TELEGRAM_BOT_TOKEN + "/setWebhook", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: url.origin + "/telegram/webhook", secret_token: env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ["message", "callback_query"], drop_pending_updates: false }),
          signal: AbortSignal.timeout(10000)
        });
        const result = await telegramResponse.json().catch(() => ({}));
        if (!telegramResponse.ok || result.ok !== true) return json({ ok: false, error: "telegram_webhook_registration_failed", description: String(result.description || "Telegram API error") }, 502);
        return json({ ok: true, webhook_registered: true, endpoint: url.origin + "/telegram/webhook", telegram: result.description || "Webhook was set" });
      }
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "SYNORA Telegram Hub", version: "1.2.0", mode: "telegram-to-manus-auto-delivery" });
    }
    if (request.method === "POST" && url.pathname === "/internal/telegram/send") {
      if (!env.GITHUB_ACTIONS_TOKEN || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ALLOWED_CHAT_ID || !env.HUB_STATE) {
        return json({ ok: false, error: "not_configured" }, 503);
      }
      const authorization = request.headers.get("authorization") || "";
      const match = authorization.match(/^Bearer\s+(.+)$/i);
      if (!match || !constantTimeEqual(match[1], env.GITHUB_ACTIONS_TOKEN)) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }
      let payload;
      try { payload = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      const chatId = String(payload.chat_id || "");
      const messageText = String(payload.text || "").trim();
      const deliveryId = String(payload.delivery_id || "");
      const jobId = String(payload.job_id || "");
      const rawAttachments = Array.isArray(payload.attachments) ? payload.attachments : [];
      if (chatId !== String(env.TELEGRAM_ALLOWED_CHAT_ID)) return json({ ok: false, error: "chat_not_allowed" }, 403);
      if (!/^[0-9]{1,12}$/.test(deliveryId)) return json({ ok: false, error: "invalid_delivery_id" }, 400);
      if (!/^[0-9a-f-]{36}$/i.test(jobId)) return json({ ok: false, error: "invalid_job_id" }, 400);
      if ((!messageText && rawAttachments.length === 0) || messageText.length > 30000) return json({ ok: false, error: "invalid_message" }, 400);
      if (rawAttachments.length > 4) return json({ ok: false, error: "too_many_attachments" }, 413);

      const attachments = [];
      for (const item of rawAttachments) {
        let source;
        try { source = new URL(String(item?.url || "")); } catch { return json({ ok: false, error: "invalid_attachment_url" }, 400); }
        const host = source.hostname.toLowerCase();
        if (source.protocol !== "https:" || !(host === "manuscdn.com" || host.endsWith(".manuscdn.com")) || source.username || source.password || (source.port && source.port !== "443")) {
          return json({ ok: false, error: "attachment_host_not_allowed" }, 400);
        }
        const sizeBytes = Number(item?.size_bytes || item?.size || 0);
        if (Number.isFinite(sizeBytes) && sizeBytes > 15 * 1024 * 1024) return json({ ok: false, error: "attachment_too_large" }, 413);
        attachments.push({
          url: source.href,
          file_name: safeTelegramFilename(item?.filename || item?.file_name || "manus-output.bin"),
          mime_type: String(item?.mime_type || item?.content_type || "application/octet-stream").slice(0, 120),
          size_bytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0
        });
      }

      const deliveryBase = "github-bridge:" + deliveryId;
      try {
        const job = (await stateRequest(env, "/jobs/" + jobId)).job;
        if (!job || String(job.chatId) !== chatId) return json({ ok: false, error: "job_destination_mismatch" }, 403);

        const deliveredFiles = [];
        const deliveryFailures = [];
        for (let index = 0; index < attachments.length; index++) {
          const attachment = attachments[index];
          try {
            const delivery = await deliverTelegramOnce(env, deliveryBase + ":file:" + index, () =>
              telegramSendManusDocument(env, chatId, attachment));
            if (delivery.duplicate || delivery.result?.validation?.ok) deliveredFiles.push(attachment.file_name);
          } catch (error) {
            deliveryFailures.push({
              fileName: attachment.file_name,
              reason: String(error?.code || error?.message || "telegram_delivery_failed").slice(0, 160)
            });
          }
        }

        const qualityStatus = deliveryFailures.length ? "warning" : "passed";
        const eventId = deliveryBase;
        await stateRequest(env, "/jobs/" + jobId + "/completion", "POST", {
          eventId, message: messageText, provider: "manus", model: job.model || null,
          attachments: attachments.map(item => ({
            file_name: item.file_name, mime_type: item.mime_type, size_bytes: item.size_bytes
          }))
        });
        await stateRequest(env, "/jobs/" + jobId + "/verification", "POST", {
          status: qualityStatus,
          checkedAt: Date.now(),
          expectedArtifacts: requestExpectsArtifact(job.text || ""),
          receivedArtifacts: attachments.length,
          validatedArtifacts: deliveredFiles.length,
          archiveVerified: false,
          telegramDelivered: deliveredFiles.length,
          deliveryFailures,
          warnings: deliveryFailures.map(item => "تحویل فایل " + item.fileName + " تأیید نشد.")
        });

        await setExecutionStep(env, jobId, "approval", "completed", "تأیید انسانی GitHub ثبت شد.");
        await setExecutionStep(env, jobId, "execute", "completed", "Manus اجرای درخواست را به پایان رساند.");
        await setExecutionStep(env, jobId, "verify", qualityStatus === "passed" ? "completed" : "blocked",
          qualityStatus === "passed" ? "پاسخ و پیوست‌ها برای تحویل آماده‌اند." : "برخی پیوست‌ها در تحویل تلگرام نیازمند بررسی‌اند.");
        await setExecutionStep(env, jobId, "deliver", deliveryFailures.length ? "blocked" : "completed",
          deliveryFailures.length ? "تحویل متن انجام شد؛ بعضی فایل‌ها ارسال نشدند." : "پاسخ و فایل‌ها به گفت‌وگوی تلگرام تحویل شدند.");

        const attribution = formatProviderAttribution(job.provider || "manus", job.model);
        const finalText = [messageText, attribution].filter(Boolean).join("\\n\\n");
        await deliverJobTextOnce(env, jobId, chatId, deliveryBase + ":text", finalText);

        return json({
          ok: true, delivered: true, delivered_text: Boolean(messageText),
          edited_status_message: Boolean(job.statusMessageId),
          delivered_files: deliveredFiles.length, failed_files: deliveryFailures
        });
      } catch (error) {
        return json({ ok: false, error: String(error?.code || error?.message || "telegram_delivery_failed").slice(0, 160) }, 502);
      }
    }
    if (url.pathname === "/hub/preview/telegram") {
      if (url.hostname !== "synora-telegram-hub-preview.saeidsalimissb76.workers.dev") {
        return json({ ok: false, error: "not_found" }, 404);
      }
      if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
      const required = ["TELEGRAM_WEBHOOK_SECRET", "TELEGRAM_OWNER_USER_ID", "TELEGRAM_ALLOWED_CHAT_ID", "MANUS_API_KEY"];
      if (required.some(key => !env[key]) || !env.HUB_JOBS) return json({ ok: false, error: "hub_preview_not_configured" }, 503);
      const suppliedSecret = request.headers.get("x-telegram-bot-api-secret-token") || "";
      if (!constantTimeEqual(suppliedSecret, env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false, error: "unauthorized" }, 401);
      let update;
      try { update = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      if (!Number.isSafeInteger(Number(update?.update_id))) return json({ ok: true, ignored: true });
      const message = update?.message;
      if (!isOwnerMessage(message, env)) return json({ ok: true, ignored: true, reason: "not_owner_message" });
      const coreRequest = createTelegramCoreRequest(update, { authorized: true });
      if (!coreRequest) return json({ ok: true, ignored: true, reason: "unsupported_update" });
      try {
        const runtime = createHubRuntime(env, String(message.from.id));
        const submitted = await runtime.kernel.submit(coreRequest);
        const execution = await runtime.kernel.run(submitted.job.id);
        return json({
          ok: true,
          jobId: execution.job.id,
          status: execution.job.status,
          duplicate: submitted.duplicate,
          route: execution.job.plan.route,
          externalTaskStarted: execution.job.status === "waiting_agent"
        }, submitted.job.status === "queued" || execution.job.status === "waiting_agent" ? 202 : 200);
      } catch (error) {
        const code = String(error?.code || "HUB_PREVIEW_SUBMISSION_FAILED").slice(0, 120);
        const status = code === "HUB_ROUTE_NOT_AGENT_EXECUTABLE" ? 409
          : code === "HUB_AGENT_UNAVAILABLE" ? 503 : 502;
        return json({ ok: false, error: code }, status);
      }
    }
    if (request.method === "POST" && url.pathname === "/manus/webhook") {
      return handleManusWebhook(request, env);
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
    if (!Number.isSafeInteger(Number(update?.update_id))) return json({ ok: true, ignored: true });
    if (update?.callback_query) {
      try { await handleTelegramCallback(update.callback_query, env); return json({ ok: true, callback: true }); }
      catch { return json({ ok: true, callback: true, error: "callback_failed" }); }
    }
    const message = update?.message;
    if (!isOwnerMessage(message, env)) return json({ ok: true, ignored: true });

    // Telegram may redeliver the same update when a webhook response is delayed.
    // Claim and close the update before side effects so each Telegram update is handled once.
    const telegramUpdateEventId = "telegram-update-" + String(update.update_id);
    const telegramUpdateClaim = await stateRequest(env, "/events/" + encodeURIComponent(telegramUpdateEventId) + "/claim", "POST", {});
    if (!telegramUpdateClaim.acquired) return json({ ok: true, duplicate: true });
    await stateRequest(env, "/events/" + encodeURIComponent(telegramUpdateEventId) + "/done", "POST", {});

    const raw = String(message.text || message.caption || "").trim();

    // Ledger links open the bot privately; verify the original owner and group.
    if (message.chat.type === "private") {
      const match = raw.match(/^\/start\s+ledger_([0-9a-f-]{36})$/i);
      if (!match) return json({ ok: true, ignored: true, reason: "private_chat_not_enabled" });
      const jobId = match[1];
      try {
        const found = await stateRequest(env, "/jobs/" + jobId);
        const job = found?.job;
        if (!job
          || String(job.ownerId) !== String(message.from.id)
          || String(job.chatId) !== String(env.TELEGRAM_ALLOWED_CHAT_ID)) {
          await telegramSend(env, message.chat.id, "این گزارش پیدا نشد یا دسترسی به آن مجاز نیست.", null);
          return json({ ok: true, ledger: false, reason: "not_found_or_forbidden" });
        }
        await reportLedger({ ...message, text: "/ledger " + jobId }, env, "", job.chatId);
        return json({ ok: true, ledger: true, deepLink: true });
      } catch (error) {
        await telegramSend(env, message.chat.id, "دریافت گزارش از طریق لینک انجام نشد. لطفاً از فرمان /ledger در گروه استفاده کن.", null);
        return json({ ok: false, ledger: false, error: String(error?.message || "LEDGER_DEEP_LINK_FAILED").slice(0, 120) }, 502);
      }
    }

    // Project lifecycle commands operate only on the owner's selected project.
    const lifecycleCommand = raw.match(/^\/project_(rename|description|link|unlink|pause|resume)(?:@\w+)?(?:\s+([\s\S]+))?$/i);
    if (lifecycleCommand) {
      const action = lifecycleCommand[1].toLowerCase();
      const value = String(lifecycleCommand[2] || "").trim();
      const active = await stateRequest(env, "/projects/active?chatId=" + encodeURIComponent(message.chat.id) + "&ownerId=" + encodeURIComponent(message.from.id));
      if (!active.project) {
        await telegramSend(env, message.chat.id, "ابتدا از فهرست پروژه‌ها یک پروژه را انتخاب کن.");
        return json({ ok: true, projectLifecycle: false, reason: "no_active_project" });
      }
      let operation, extra = {};
      if (action === "rename") { operation = "rename"; extra.name = value; }
      else if (action === "description") { operation = "description"; extra.description = value; }
      else if (action === "link") {
        const parts = value.split(/\s+/);
        operation = "github_bind"; extra.repository = parts[0] || ""; extra.branch = parts.slice(1).join(" ");
      } else if (action === "unlink") operation = "github_unbind";
      else operation = action;
      try {
        if (operation === "github_bind") {
          const verified = await verifyGithubProjectReference(env, extra.repository, extra.branch);
          extra.verifiedAt = Date.now();
          extra.defaultBranch = verified.defaultBranch;
        }
        const saved = await stateRequest(env, "/projects/" + encodeURIComponent(active.project.id) + "/lifecycle", "POST", {
          chatId: message.chat.id, ownerId: message.from.id, operation, ...extra
        });
        await telegramSend(env, message.chat.id, "✅ تغییر پروژه ثبت شد.\nنام: " + saved.project.name
          + "\nوضعیت: " + (saved.project.lifecycleStatus === "paused" ? "متوقف" : "فعال")
          + (saved.project.githubRepo ? "\nGitHub: " + saved.project.githubRepo + " · " + saved.project.githubBranch : ""));        // Keep lifecycle controls available after every successful update.
        await sendProjectManagement(env, message.chat.id, saved.project);
      } catch (error) {
        await telegramSend(env, message.chat.id, "تغییر پروژه ثبت نشد. قالب‌ها:\n/project_rename نام جدید\n/project_description توضیحات\n/project_link owner/repository branch\nعلت: " + String(error?.code || "PROJECT_UPDATE_FAILED"));
      }
      return json({ ok: true, projectLifecycle: true });
    }

    // Hierarchical persistent reply-keyboard actions.
    if (await handlePersistentMenuText(message, env, raw)) return json({ ok: true, replyKeyboard: "menu_action" });

    // Persistent reply-keyboard actions. These buttons stay below the message composer.
    if (raw === "📊 گزارش آخر") {
      await reportLatestLedger({ ...message, text: "آخرین درخواست" }, env);
      return json({ ok: true, replyKeyboard: "latest_ledger" });
    }
    if (raw === "📁 پروژه‌های من") {
      try {
        const projects = await createWorkspaceGateway(env).listProjects();
        if (!projects.length) {
          await telegramSend(env, message.chat.id, "در Workspace هنوز پروژه‌ای ثبت نشده است.");
        } else {
          const lines = projects.slice(0, 20).map((project, index) =>
            (index + 1) + ". " + project.name + " — " + project.status + "\n   /workspace " + project.slug
          );
          await telegramSendLongText(env, message.chat.id, "🗂 پروژه‌های ذخیره‌شده در Workspace:\n\n" + lines.join("\n\n"));
        }
      } catch (error) {
        await telegramSend(env, message.chat.id, "خواندن فهرست پروژه‌ها انجام نشد. کد خطا: " + String(error?.code || "WORKSPACE_READ_FAILED").slice(0, 100));
      }
      return json({ ok: true, replyKeyboard: "projects" });
    }
    if (raw === "🧠 عامل‌ها") {
      const lines = listProviders(env).map(provider => {
        const state = provider.available ? "آماده" : provider.configured ? "نیازمند تکمیل آداپتور" : provider.mode === "planned" ? "در صف اتصال" : "نیازمند Secret";
        return "• " + provider.label + " — " + state;
      });
      await telegramSendLongText(env, message.chat.id, "🧠 عامل‌های SYNORA:\n\n" + lines.join("\n"));
      return json({ ok: true, replyKeyboard: "providers" });
    }
    if (raw === "📖 راهنما") {
      await telegramSendLongText(env, message.chat.id, buildCommandsHelp());
      return json({ ok: true, replyKeyboard: "help" });
    }
    if (raw === "🏠 منوی اصلی") {
      await telegramSend(env, message.chat.id,
        "صفحه اصلی SYNORA — برای شروع کار، درخواستت را همین‌جا بنویس.",
        mainKeyboard());
      return json({ ok: true, replyKeyboard: "home" });
    }

    // Normalize invisible separators that can be introduced by Telegram clients,
    // then parse the command and task ID as independent tokens.
    const normalizedCommandText = raw
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .trim();
    const commandTokens = normalizedCommandText.split(/\s+/);
    const recoveryCommand = normalizedCommandText.match(/^\/recover(?:@\w+)?\s+([0-9a-f-]{36})$/i);
    if (recoveryCommand) {
      const jobId = recoveryCommand[1];
      try {
        const found = await stateRequest(env, "/jobs/" + jobId);
        const job = found?.job;
        if (!job || String(job.chatId) !== String(message.chat.id)
          || String(job.ownerId) !== String(message.from.id)
          || job.provider !== "manus" || !job.taskId) {
          await telegramSend(env, message.chat.id,
            "این درخواست برای بازیابی در این گفت‌وگو مجاز نیست یا Task مانوس ثبت نشده است.");
          return json({ ok: false, error: "RECOVERY_JOB_NOT_FOUND_OR_FORBIDDEN" });
        }
        if (["completed", "completed_with_warnings", "cancelled"].includes(job.state)) {
          await telegramSend(env, message.chat.id, "این درخواست قبلاً با موفقیت نهایی شده است؛ بازیابی دوباره اجرا نشد.");
          return json({ ok: true, recovery: "already_terminal" });
        }
        await telegramSend(env, message.chat.id,
          "🔄 بازیابی همان Task موجود Manus آغاز شد. هیچ Task تازه‌ای ساخته نمی‌شود.");
        const attempted = await runSafeRecovery(env, jobId);
        await telegramSend(env, message.chat.id, attempted
          ? "درخواست بازیابی اجرا شد. برای دیدن نتیجه و رسیدهای واقعی، گزارش را با /ledger " + jobId + " دریافت کن."
          : "بازیابی هنوز قابل اجرا نیست؛ ممکن است Task کمتر از پنج دقیقه پیش به‌روزرسانی شده باشد، در حال بازیابی باشد یا به بررسی دستی سپرده شده باشد. هیچ Task تازه‌ای ساخته نشد.");
        return json({ ok: true, recovery: attempted ? "attempted" : "not_claimed", jobId });
      } catch (error) {
        const code = String(error?.code || error?.message || "RECOVERY_FAILED").slice(0, 140);
        await telegramSend(env, message.chat.id, "بازیابی امن انجام نشد. علت: " + code);
        return json({ ok: false, error: code }, 502);
      }
    }
    const archiveCommand = (commandTokens[0] || "").match(/^\/archive_status(?:@[^\s]+)?$/i);
    // If the user sends the Task ID as a separate follow-up message, treat it as
    // an archive lookup instead of routing the opaque ID to Gemini/another model.
    const standaloneTaskId = /^[a-zA-Z0-9_-]{20,100}$/.test(normalizedCommandText);

    if (archiveCommand || standaloneTaskId) {
      const taskId = standaloneTaskId ? normalizedCommandText : (commandTokens[1] || "");
      if (!/^[a-zA-Z0-9_-]{8,100}$/.test(taskId) || (!standaloneTaskId && commandTokens.length !== 2)) {
        await telegramSend(env, message.chat.id, "شناسه Task معتبر نیست. فرمان را در یک پیام و دقیقاً به این شکل بفرست:\n/archive_status TASK_ID");
        // Telegram retries webhook deliveries when it receives a non-2xx response.
        return json({ ok: true, error: "MANUS_TASK_ID_REQUIRED" });
      }
      try {
        const files = await listManusTaskArtifactsFromGitHub(env, taskId, MANUS_ARCHIVE_PREVIEW_BRANCH);
        if (!files.length) {
          await telegramSend(env, message.chat.id, "برای این Task در آرشیو Preview فایلی پیدا نشد. این فرمان فقط GitHub را می‌خواند و Manus را فراخوانی نمی‌کند.");
          return json({ ok: true, taskId: taskId, archived: 0, branch: MANUS_ARCHIVE_PREVIEW_BRANCH });
        }
        const lines = files.map(file => "• " + file.file_name + " — " + file.size_bytes + " بایت\nGitHub: " + file.url + "\nدانلود مستقیم: " + (file.download_url || file.url));
        await telegramSendLongText(env, message.chat.id,
          "📁 فایل‌های آرشیوشده در Preview\nTask: " + taskId + "\nتعداد فایل: " + files.length + "\nشاخه: " + MANUS_ARCHIVE_PREVIEW_BRANCH + "\n\n" + lines.join("\n\n"));
        return json({ ok: true, taskId: taskId, archived: files.length, branch: MANUS_ARCHIVE_PREVIEW_BRANCH });
      } catch (error) {
        const code = String(error?.code || error?.message || "GITHUB_ARCHIVE_LIST_FAILED").replace(/[\r\n]+/g, " ").slice(0, 180);
        await telegramSend(env, message.chat.id, "❌ خواندن آرشیو انجام نشد.\nعلت: " + code);
        return json({ ok: false, error: code }, 502);
      }
    }
    if (/^\/archive_zip(?:@\w+)?(?:\s+|$)/i.test(normalizedCommandText)) {
      const zipTokens = normalizedCommandText.split(/\s+/);
      const taskId = zipTokens[1] || "";
      if (zipTokens.length !== 2 || !/^[a-zA-Z0-9_-]{8,100}$/.test(taskId)) {
        await telegramSend(env, message.chat.id, "شناسه Task معتبر نیست. فرمان را دقیقاً به این شکل بفرست:\n/archive_zip TASK_ID");
        return json({ ok: true, error: "MANUS_TASK_ID_REQUIRED" });
      }
      let statusMessage;
      try {
        statusMessage = await telegramSend(env, message.chat.id,
          "📦 وضعیت ساخت ZIP\n\n🟡 درخواست ثبت شد؛ در انتظار شروع بسته‌بندی...\nTask: " + taskId, null);
        const requested = await requestManusArchiveZip(env, taskId, MANUS_ARCHIVE_PREVIEW_BRANCH, {
          chatId: message.chat.id,
          messageId: statusMessage.message_id
        });
        return json({ ok: true, taskId, zipRequested: true, commitSha: requested.commitSha, statusMessageId: statusMessage.message_id });
      } catch (error) {
        const code = String(error?.code || error?.message || "GITHUB_ARCHIVE_ZIP_REQUEST_FAILED").replace(/[\r\n]+/g, " ").slice(0, 180);
        const failureText = "📦 وضعیت ساخت ZIP\n\n🔴 ثبت درخواست ناموفق بود.\nعلت: " + code + "\nTask: " + taskId;
        if (statusMessage?.message_id) {
          await telegramEdit(env, message.chat.id, statusMessage.message_id, failureText).catch(() => {});
        } else {
          await telegramSend(env, message.chat.id, failureText, null).catch(() => {});
        }
        return json({ ok: false, error: code }, 502);
      }
    }
    if (/^\/archive_latest(?:@\w+)?$/i.test(raw)) {
      await telegramSend(env, message.chat.id, "در حال پیدا کردن آخرین Task تکمیل‌شده Manus و بررسی پیوست‌های آن؛ هیچ Task تازه‌ای ساخته نمی‌شود و مقصد فقط Preview است.");
      try {
        const result = await archiveLatestManusTaskToPreview(env);
        const lines = result.archived.map(item => [
          "• " + item.file_name + " — " + item.size_bytes + " بایت",
          item.path,
          "GitHub: " + item.url,
          "دانلود مستقیم: " + (item.raw_url || item.url),
          "SHA-256: " + item.verification.sha256,
          "GitHub Blob SHA: " + item.verification.githubBlobSha
        ].join("\n"));
        await telegramSendLongText(env, message.chat.id,
          "✅ آخرین Task در Preview آرشیو شد\nTask: " + result.taskId
          + (result.taskTitle ? "\nعنوان: " + result.taskTitle : "")
          + "\nوضعیت: " + result.taskStatus
          + "\n\n" + lines.join("\n\n"));
        return json({ ok: true, taskId: result.taskId, archived: result.archived.length, branch: MANUS_ARCHIVE_PREVIEW_BRANCH });
      } catch (error) {
        const code = String(error?.code || error?.message || "MANUS_LATEST_ARCHIVE_FAILED").replace(/[\r\n]+/g, " ").slice(0, 180);
        const messageText = code === "MANUS_NO_COMPLETED_TASK_FOUND"
          ? "در فهرست Manus هیچ Task تکمیل‌شدهٔ آمادهٔ آرشیو پیدا نشد."
          : code === "MANUS_TASK_HAS_NO_DOWNLOADABLE_ATTACHMENTS"
            ? "آخرین Task تکمیل‌شده پیوست قابل دانلود ندارد؛ Task قدیمی‌تری را خودکار انتخاب نکردم."
            : "آرشیو آخرین Task انجام نشد. علت: " + code;
        await telegramSend(env, message.chat.id, "❌ " + messageText + "\nهیچ Task تازه‌ای ساخته نشد.");
        return json({ ok: false, error: code }, 502);
      }
    }
    if (/^\/archive_task(?:@\w+)?(?:\s|$)/i.test(raw)) {
      const match = raw.match(/^\/archive_task(?:@\w+)?\s+([a-zA-Z0-9_-]{8,100})$/i);
      if (!match) {
        await telegramSend(env, message.chat.id, "برای آرشیو هر Task متوقف‌شده، شناسه آن را بفرست:\n/archive_task TASK_ID");
        return json({ ok: false, error: "MANUS_TASK_ID_REQUIRED" }, 400);
      }
      const taskId = match[1];
      await telegramSend(env, message.chat.id, "در حال بررسی Task " + taskId + " و بازیابی فایل‌های خروجی آن؛ هیچ Task تازه‌ای ساخته نمی‌شود و مقصد فقط شاخه Preview است.");
      try {
        const result = await archiveManusTaskToPreview(env, taskId);
        const lines = result.archived.map(item => [
          "• " + item.file_name + " — " + item.size_bytes + " بایت",
          item.path,
          "GitHub: " + item.url,
          "SHA-256: " + item.verification.sha256,
          "GitHub Blob SHA: " + item.verification.githubBlobSha
        ].join("\n"));
        await telegramSendLongText(env, message.chat.id,
          "✅ آرشیو Preview تأیید شد\nTask: " + result.taskId + "\nTask status: " + result.taskStatus + "\n\n" + lines.join("\n\n"));
        return json({ ok: true, taskId: result.taskId, archived: result.archived.length, branch: MANUS_ARCHIVE_PREVIEW_BRANCH });
      } catch (error) {
        const code = String(error?.code || error?.message || "MANUS_PREVIEW_ARCHIVE_FAILED").replace(/[\\r\\n]+/g, " ").slice(0, 180);
        await telegramSend(env, message.chat.id, "❌ آرشیو انجام نشد؛ هیچ Task تازه‌ای ساخته نشد.\nعلت: " + code);
        return json({ ok: false, error: code }, 502);
      }
    }
    const repliedDocument = message.reply_to_message?.document || null;
    if (repliedDocument && !raw) {
      await telegramSend(env, message.chat.id, "فایل شناسایی شد؛ حالا در پاسخ به همان پیام فایل، دستور انجام کار را هم بنویس.");
      return json({ ok: true, ignored: true, reason: "attachment_reply_text_required" });
    }
    if (!raw) {
      await telegramSend(env, message.chat.id, "برای اتصال فایل، روی پیام فایل Reply بزن و دستور را در همان پاسخ بنویس. فایلِ بدون متن یا پیام مستقل به درخواست دیگری متصل نمی‌شود.");
      return json({ ok: true, ignored: true, reason: "reply_with_instruction_required" });
    }
    if (/^\/(?:commands|help)(?:@\w+)?$/i.test(raw)) {
      await telegramSendLongText(env, message.chat.id, buildCommandsHelp(), "");
      return json({ ok: true, commands: true });
    }
    if (/^\/workspace(?:@\w+)?(?:\s+|$)/i.test(raw)) {
      const match = raw.match(/^\/workspace(?:@\w+)?(?:\s+(.+))?$/i);
      const reference = String(match?.[1] || "").trim();
      try {
        const workspace = createWorkspaceGateway(env);
        if (!reference) {
          const projects = await workspace.listProjects();
          if (!projects.length) {
            await telegramSend(env, message.chat.id, "در Workspace پروژه ثبت‌شده‌ای پیدا نشد.");
          } else {
            const lines = projects.slice(0, 20).map((project, index) =>
              (index + 1) + ". " + project.name + " — " + project.status + "\n   /workspace " + project.slug
            );
            await telegramSendLongText(env, message.chat.id,
              "🗂 پروژه‌های ذخیره‌شده در Workspace (شاخه synora-workspace):\n\n" + lines.join("\n\n") +
              "\n\nبرای مشاهده مشخصات هر پروژه، دستور /workspace SLUG را بفرست. این فرمان فقط‌خواندنی است.");
          }
        } else {
          const project = await workspace.getProject(reference);
          const lines = [
            "📁 " + project.name,
            "شناسه: " + project.project_id,
            "وضعیت ثبت‌شده: " + project.status,
            "مخزن: " + project.repository,
            "شاخه: " + project.branch,
            "مسیر: " + project.path,
            "",
            "خلاصه:", project.summary || "ثبت نشده",
            "",
            "نقاط ورود:", ...(project.entry_points.length ? project.entry_points.map(item => "• " + item) : ["ثبت نشده"]),
            "",
            "آخرین وضعیت تست:", project.test_record ? [project.test_record.status, project.test_record.command, project.test_record.result].filter(Boolean).join(" — ") : "ثبت نشده",
            "",
            "README:", project.readme || "وجود ندارد",
            "",
            "این اطلاعات از شاخه synora-workspace خوانده شده‌اند؛ هیچ فایلی تغییر نکرده است."
          ];
          await telegramSendLongText(env, message.chat.id, lines.join("\n").slice(0, 9000));
        }
      } catch (error) {
        const code = String(error?.code || "WORKSPACE_READ_FAILED");
        const messageText = code === "WORKSPACE_NOT_CONFIGURED"
          ? "اتصال خواندن Workspace آماده نیست؛ تنظیمات دسترسی GitHub در این Worker در دسترس نیست."
          : code === "WORKSPACE_PROJECT_NOT_FOUND" || code === "WORKSPACE_RESOURCE_NOT_FOUND"
            ? "پروژه یا فایل موردنظر در شاخه synora-workspace پیدا نشد."
            : code === "WORKSPACE_PERMISSION_DENIED"
              ? "دسترسی GitHub برای خواندن Workspace کافی نیست."
              : "خواندن Workspace ناموفق بود. کد خطا: " + code;
        await telegramSend(env, message.chat.id, messageText);
      }
      return json({ ok: true, workspace: true, reference: reference || null });
    }
    if (/^\/guardian(?:@\w+)?(?:\s+(status|on|off))?$/i.test(raw)) {
      const match = raw.match(/^\/guardian(?:@\w+)?(?:\s+(status|on|off))?$/i);
      const action = String(match?.[1] || "").toLowerCase();
      if (action === "on" || action === "off") {
        const enabled = action === "on";
        const saved = await stateRequest(env, "/guardian/auto-control", "POST", { enabled });
        const runs = await stateRequest(env, "/guardian/auto-run");
        await telegramSend(env, message.chat.id, formatGuardianAutoStatus(saved.control, runs.latest), guardianControlKeyboard(enabled));
        return json({ ok: true, guardianAutoEnabled: enabled });
      }
      if (action === "status") {
        const [controlResult, runResult] = await Promise.all([stateRequest(env, "/guardian/auto-control"), stateRequest(env, "/guardian/auto-run")]);
        const control = controlResult.control || { enabled: true };
        await telegramSend(env, message.chat.id, formatGuardianAutoStatus(control, runResult.latest), guardianControlKeyboard(control.enabled !== false));
        return json({ ok: true, guardianAutoEnabled: control.enabled !== false, latestRun: runResult.latest || null });
      }
      try {
        const report = await runGuardianCheck(env, value => stateRequest(env, "/guardian", "POST", value));
        await telegramSendLongText(env, message.chat.id, formatGuardianReport(report));
        return json({ ok: true, guardian: report.status });
      } catch (error) {
        await telegramSend(env, message.chat.id, "❌ بررسی Guardian انجام نشد. کد خطا: " + String(error?.code || "GUARDIAN_CHECK_FAILED").slice(0, 100));
        return json({ ok: false, error: "GUARDIAN_CHECK_FAILED" }, 502);
      }
    }
    if (raw === "/models" || raw.startsWith("/models@")) {
      const lines = listProviders(env).map(provider => {
        const state = provider.available ? "آماده" : provider.configured ? "نیازمند تکمیل آداپتور" : provider.mode === "planned" ? "در صف اتصال" : "نیازمند Secret";
        return "• " + provider.label + " — " + state;
      });
      const newline = String.fromCharCode(10);
      await telegramSend(env, message.chat.id, "فهرست عامل‌های SYNORA:" + newline + lines.join(newline) + newline + newline + "مغز اصلی: Manus — انتخاب دستی مدل متنی: /use gemini یا /use groq یا /use openrouter — بازگشت به Manus: /use auto");
      return json({ ok: true, models: true });
    }
    if (/^\/(?:auto|manus|gemini|groq|openrouter)(?:@\w+)?$/i.test(raw)) {
      const selected = raw.match(/^\/(auto|manus|gemini|groq|openrouter)/i)[1].toLowerCase();
      const info = listProviders(env).find(item => item.id === selected);
      if (selected !== "auto" && !info?.available) {
        await telegramSend(env, message.chat.id, "این عامل هنوز آماده نیست؛ انتخاب فعلی تغییر نکرد.");
        return json({ ok: false, error: "provider_not_configured" });
      }
      await stateRequest(env, "/settings/provider", "POST", { provider: selected, mode: selected === "auto" ? "auto" : "manual" });
      await telegramSend(env, message.chat.id, "حالت مسیریابی SYNORA تغییر کرد: " + (selected === "auto" ? "خودکار" : selected));
      return json({ ok: true, provider: selected });
    }
    const useCommand = parseUseCommand(raw);
    if (useCommand) {
      const selected = useCommand.provider;
      if (!selected) {
        const current = await getSelectedProvider(env);
        await telegramSend(env, message.chat.id, "حالت فعلی: " + current + "\\nبرای تغییر: /use auto یا /use manus یا /use gemini یا /use groq یا /use openrouter");
        return json({ ok: true, provider: current });
      }
      if (!["auto", "manus", "gemini", "groq", "openrouter"].includes(selected)) {
        await telegramSend(env, message.chat.id, "گزینه‌ها: auto، manus، gemini، groq، openrouter");
        return json({ ok: false, error: "provider_not_supported" });
      }
      const info = listProviders(env).find(item => item.id === selected);
      if (selected !== "auto" && !info?.available) {
        await telegramSend(env, message.chat.id, "این عامل هنوز آماده نیست. ابتدا Secret مربوط به آن را در Worker ثبت کن.");
        return json({ ok: false, error: "provider_not_configured" });
      }
      await stateRequest(env, "/settings/provider", "POST", { provider: selected, mode: selected === "auto" ? "auto" : "manual" });
      if (useCommand.text) {
        message.text = useCommand.text;
        message.caption = undefined;
      } else {
        await telegramSend(env, message.chat.id, "حالت مسیریابی SYNORA تغییر کرد: " + (selected === "auto" ? "خودکار" : selected));
        return json({ ok: true, provider: selected });
      }
    }
    if (/^\/commands_check(?:@\w+)?$/i.test(raw)) {
      const chatScope = { type: "chat", chat_id: String(message.chat.id) };
      const checks = [];
      try {
        await telegramSetCommands(env, message.chat.id);
        checks.push("ثبت فرمان‌ها: موفق");
      } catch (error) {
        checks.push("ثبت فرمان‌ها: ناموفق (" + String(error.message || "unknown").replace(/[^a-zA-Z0-9_ -]/g, "").slice(0, 90) + ")");
      }
      for (const scope of [chatScope, { type: "all_group_chats" }, { type: "default" }]) {
        try {
          const commands = await telegramGetCommands(env, scope);
          checks.push(scope.type + ": " + (commands.length ? commands.map(command => "/" + command).join("، ") : "فهرست خالی"));
        } catch (error) {
          checks.push(scope.type + ": خواندن ناموفق");
        }
      }
      await telegramSend(env, message.chat.id, "گزارش بررسی فرمان‌های تلگرام در همین گروه:\n" + checks.join("\n"), mainKeyboard());
      return json({ ok: true, commands_check: true });
    }
    if (/^\/?start(?:@\w+)?$/i.test(raw)) {
      let registration = "ثبت فرمان‌ها انجام شد.";
      try {
        await telegramSetCommands(env, message.chat.id);
      } catch (error) {
        registration = "ثبت فرمان‌ها ناموفق بود؛ برای بررسی /commands_check را بفرست.";
      }
      await telegramSend(env, message.chat.id, "به SYNORA خوش آمدی. " + registration + " از منوی چندمرحله‌ای پایین صفحه استفاده کن؛ برای شروع کار هم کافی است درخواستت را در گروه بنویسی.", persistentKeyboard("home", env));
      return json({ ok: true, help: true });
    }
    const statusRef = {};
    try {
      if (/^\/ledger(?:@\w+)?(?:\s+|$)/i.test(raw)) {
        await reportLedger(message, env);
        return json({ ok: true, ledger: true });
      }
      if (/^\/status(?:@\w+)?(?:\s+|$)/i.test(raw)) {
        await reportStatus(message, env);
        return json({ ok: true, status: true });
      }
      if (isLedgerLookupRequest(raw)) {
        await reportLatestLedger(message, env);
        return json({ ok: true, ledgerLookup: true });
      }
      // Preview-gated bridge: ordinary owner messages enter the same Hub
      // runtime used by the Preview ingress. Legacy commands and callbacks
      // above retain their existing behavior; Production remains unchanged
      // unless its operator explicitly enables this flag and provisions HUB_JOBS.
      if ((url.hostname === "synora-telegram-hub-preview.saeidsalimissb76.workers.dev" || env.HUB_TELEGRAM_CORE_ENABLED === "true") && env.HUB_JOBS && !repliedDocument) {
        const coreRequest = createTelegramCoreRequest(update, { authorized: true });
        if (coreRequest) {
          let hubStage = "runtime_init";
          try {
            const runtime = createHubRuntime(env, String(message.from.id));
            hubStage = "hub_submit";
            const submitted = await runtime.kernel.submit(coreRequest);
            hubStage = "hub_run";
            const execution = await runtime.kernel.run(submitted.job.id);
            const jobId = String(execution.job.id);
            const statusText = execution.job.status === "waiting_agent"
              ? "درخواستت به هسته SYNORA سپرده شد و برای Manus ارسال شد. نتیجه و فایل‌ها پس از تکمیل همین‌جا تحویل داده می‌شوند."
              : execution.job.status === "succeeded"
                ? "درخواست در SYNORA تکمیل شد."
                : "درخواست در SYNORA ثبت شد؛ وضعیت آن در حال پیگیری است.";
            await telegramSendLongText(env, message.chat.id,
              statusText + "\\nشناسه پیگیری: " + jobId);
            return json({
              ok: true,
              hub: true,
              jobId,
              status: execution.job.status,
              duplicate: submitted.duplicate === true,
              route: execution.job.plan?.route || null
            }, execution.job.status === "waiting_agent" || execution.job.status === "queued" ? 202 : 200);
          } catch (error) {
            const code = String(error?.code || "HUB_TELEGRAM_SUBMISSION_FAILED").slice(0, 120);
            const detail = String(error?.message || error || "unknown").replace(/(?:Bearer\\s+|token[=: ]+)[^\\s,;]+/gi, "[redacted]").slice(0, 240);
            console.error("SYNORA_HUB_TELEGRAM_ERROR " + JSON.stringify({
              stage: hubStage,
              code,
              name: String(error?.name || "Error").slice(0, 80),
              detail
            }));
            await telegramSend(env, message.chat.id,
              "ثبت درخواست در هسته جدید SYNORA انجام نشد. درخواست به مسیر قدیمی ارسال نشد تا اجرای تکراری ایجاد نشود. کد خطا: " + code,
              null).catch(() => {});
            return json({ ok: false, hub: true, error: code, stage: hubStage }, 502);
          }
        }
      }
      const result = await acceptRequest(message, update, env, statusRef, repliedDocument, url.origin);
      return json({ ok: true, ...result });
    } catch (error) {
      const code = error.code || "REQUEST_FAILED";
      if (statusRef.jobId) await setJobStatus(env, statusRef.jobId, message.chat.id,
        "❌ درخواست با خطا متوقف شد. علت: " + String(error.code || error.message || "خطای نامشخص").slice(0, 220)).catch(() => {});
      else await telegramSend(env, message.chat.id, "در انجام درخواست مشکلی پیش آمد. لطفاً کمی بعد دوباره تلاش کن.").catch(() => {});
      return json({ ok: true, error: code });
    }
  }
};

export { HubState };

// Exported for a future dedicated Preview Durable Object binding.
export { HubJobStoreDurableObject } from "./core/durable-job-store.js";

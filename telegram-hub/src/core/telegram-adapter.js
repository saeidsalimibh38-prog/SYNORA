/**
 * Converts a verified Telegram update into the transport-neutral Hub request.
 * Authentication is intentionally performed by the caller before this adapter.
 * Raw Telegram objects and credentials never cross the core boundary.
 */
export function createTelegramCoreRequest(update, { authorized = false } = {}) {
  if (authorized !== true) return null;
  if (!update || typeof update !== "object" || Array.isArray(update)) return null;

  const message = update.message;
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  if (!message.from || message.from.is_bot === true) return null;

  const text = String(message.text ?? message.caption ?? "").trim();
  if (!text || text.startsWith("/")) return null;

  const actorId = String(message.from.id ?? "").trim();
  const chatId = String(message.chat?.id ?? "").trim();
  const updateId = String(update.update_id ?? "").trim();
  if (!actorId || !chatId || !updateId || message.message_id == null) return null;

  const metadata = {
    telegramUpdateId: updateId,
    telegramMessageId: message.message_id == null ? null : String(message.message_id),
    telegramChatType: String(message.chat?.type || "unknown").slice(0, 30),
    telegramThreadId: message.message_thread_id == null ? null : String(message.message_thread_id),
    telegramReplyToMessageId: message.reply_to_message?.message_id == null
      ? null : String(message.reply_to_message.message_id)
  };

  return Object.freeze({
    text: text.slice(0, 30000),
    channel: "telegram",
    actorId,
    conversationId: chatId,
    idempotencyKey: "telegram:update:" + updateId,
    metadata: Object.freeze(metadata)
  });
}

/**
 * Select the attachment list from the newest assistant response.
 * A newer assistant message without files must not silently fall back to an
 * older task-level attachment revision.
 */
export function latestAssistantAttachmentSet(messages) {
  const latestAssistant = (Array.isArray(messages) ? messages : [])
    .find(item => item?.type === "assistant_message");
  if (!latestAssistant) return { found: false, attachments: [] };
  const attachments = Array.isArray(latestAssistant.assistant_message?.attachments)
    ? latestAssistant.assistant_message.attachments
    : [];
  return { found: true, attachments };
}

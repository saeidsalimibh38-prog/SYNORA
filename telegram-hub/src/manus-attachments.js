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


/**
 * Resolve files for a completed Manus task.
 * For artifact requests, inspect the full assistant history and task detail if
 * the newest assistant message contains no attachments: Manus can publish the
 * file on an earlier assistant event and finish with a text-only status event.
 * For ordinary conversation requests, never resurrect stale task attachments.
 */
export function resolveManusAttachments(detailAttachments, messages, expectsArtifact = false) {
  const rows = Array.isArray(messages) ? messages : [];
  const latest = latestAssistantAttachmentSet(rows);
  if (latest.found && latest.attachments.length) return latest.attachments;

  if (latest.found && !expectsArtifact) return [];

  const candidates = [
    ...rows.flatMap(item => item?.type === "assistant_message"
      ? (Array.isArray(item.assistant_message?.attachments) ? item.assistant_message.attachments : [])
      : []),
    ...(Array.isArray(detailAttachments) ? detailAttachments : [])
  ];
  const seen = new Set();
  return candidates.filter(item => {
    const key = String(item?.url || item?.download_url || item?.file_url || item?.file_id || item?.file_name || item?.filename || "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

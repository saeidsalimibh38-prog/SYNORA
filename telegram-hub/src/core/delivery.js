function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

/**
 * At-most-once Telegram delivery for a completed Hub job.
 * A failed or ambiguous send is marked for human review rather than retried
 * automatically, avoiding duplicate messages/files after network timeouts.
 */
export async function deliverHubJob({
  job,
  jobs,
  sendText,
  sendArtifact,
  clock = () => Date.now()
} = {}) {
  if (!job || job.status !== "succeeded") return { skipped: true, reason: "job_not_succeeded" };
  if (!jobs || typeof jobs.claimDelivery !== "function" || typeof jobs.finishDelivery !== "function") {
    throw fail("HUB_DELIVERY_STORE_CONTRACT_INVALID");
  }
  if (typeof sendText !== "function" || typeof sendArtifact !== "function") {
    throw fail("HUB_DELIVERY_SENDER_CONTRACT_INVALID");
  }
  const chatId = String(job.request?.conversationId || "").trim();
  if (!chatId) throw fail("HUB_DELIVERY_CHAT_REQUIRED");
  const eventId = "telegram:hub-job:" + String(job.id);
  const claim = await jobs.claimDelivery(job.id, eventId);
  if (!claim?.acquired) return { skipped: true, reason: claim?.reason || "delivery_already_claimed" };

  const output = job.output || {};
  const text = String(output.text || output.summary || "درخواست در SYNORA با موفقیت تکمیل شد.").slice(0, 30000);
  const artifacts = Array.isArray(output.artifacts) ? output.artifacts.slice(0, 30) : [];
  const deliveredFiles = [];
  try {
    await sendText(chatId, text + "\n\nشناسه پیگیری: " + String(job.id));
    for (const artifact of artifacts) {
      if (!artifact?.uri) continue;
      await sendArtifact(chatId, {
        url: artifact.uri,
        file_name: artifact.name,
        mime_type: artifact.mimeType || "application/octet-stream",
        size_bytes: Number(artifact.size || 0)
      });
      deliveredFiles.push(String(artifact.name || "file"));
    }
    await jobs.finishDelivery(job.id, eventId, {
      status: "delivered", updatedAt: Number(clock()), deliveredFiles
    });
    return { delivered: true, deliveredFiles };
  } catch (error) {
    const code = String(error?.code || error?.message || "HUB_TELEGRAM_DELIVERY_FAILED").slice(0, 120);
    await jobs.finishDelivery(job.id, eventId, {
      status: "review", updatedAt: Number(clock()), error: code, deliveredFiles
    }).catch(() => {});
    return { delivered: false, reviewRequired: true, error: code, deliveredFiles };
  }
}

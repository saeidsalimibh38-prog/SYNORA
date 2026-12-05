export function manusDeliveryIdentity(taskId, detail = {}) {
  const updated = String(
    detail.updated_at || detail.completed_at || detail.finished_at || detail.created_at || "terminal"
  ).slice(0, 100);
  return {
    eventId: "recovery:" + String(taskId) + ":" + updated,
    deliveryBase: "manus:" + String(taskId) + ":" + updated
  };
}

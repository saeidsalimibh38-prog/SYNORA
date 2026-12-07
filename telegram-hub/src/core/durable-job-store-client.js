/**
 * Creates an owner-scoped adapter for the HubJobStoreDurableObject namespace.
 * The namespace must be a dedicated Preview binding until a separate,
 * explicitly approved production migration is performed.
 */
export function createDurableJobStore(namespace, ownerId) {
  const owner = String(ownerId ?? "").trim();
  if (!owner || owner.length > 180) throw new TypeError("HUB_OWNER_ID_REQUIRED");
  if (!namespace || typeof namespace.idFromName !== "function" || typeof namespace.get !== "function") {
    throw new TypeError("HUB_DURABLE_OBJECT_NAMESPACE_INVALID");
  }

  const id = namespace.idFromName("synora-hub-owner:" + owner);
  const stub = namespace.get(id);
  const methods = ["createOrGet", "get", "listWaiting", "update", "claimRun", "completeOnce", "claimDelivery", "finishDelivery"];
  for (const method of methods) {
    if (typeof stub[method] !== "function") throw new TypeError("HUB_DURABLE_OBJECT_RPC_UNAVAILABLE");
  }

  return Object.freeze({
    createOrGet: job => stub.createOrGet(job),
    get: jobId => stub.get(jobId),
    listWaiting: options => stub.listWaiting(options),
    update: (jobId, patch) => stub.update(jobId, patch),
    claimRun: jobId => stub.claimRun(jobId),
    completeOnce: (jobId, eventId, patch) => stub.completeOnce(jobId, eventId, patch),
    claimDelivery: (jobId, eventId) => stub.claimDelivery(jobId, eventId),
    finishDelivery: (jobId, eventId, result) => stub.finishDelivery(jobId, eventId, result)
  });
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

/**
 * Single authoritative state store for one private SYNORA installation.
 * The caller uses one stable Durable Object ID per installation.
 */
export class HubState {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/intake") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }

      const updateId = String(input.updateId ?? "");
      const chatId = String(input.chatId ?? "");
      const ownerId = String(input.ownerId ?? "");
      const text = String(input.text ?? "").trim();

      if (!/^\d+$/.test(updateId) || !chatId || !ownerId || !text || text.length > 12000) {
        return json({ ok: false, error: "invalid_intake" }, 400);
      }

      const result = await this.ctx.storage.transaction(async txn => {
        const updateKey = "update:" + updateId;
        const previous = await txn.get(updateKey);
        if (previous) {
          const existingJob = await txn.get("job:" + previous.jobId);
          return { duplicate: true, job: existingJob || null };
        }

        const now = Date.now();
        const job = {
          id: crypto.randomUUID(),
          updateId,
          chatId,
          ownerId,
          text,
          state: "received",
          provider: null,
          attempts: 0,
          createdAt: now,
          updatedAt: now
        };

        await txn.put("job:" + job.id, job);
        await txn.put(updateKey, { jobId: job.id, createdAt: now });
        return { duplicate: false, job };
      });

      return json({ ok: true, ...result }, result.job ? 200 : 500);
    }

    if (request.method === "GET" && url.pathname.startsWith("/jobs/")) {
      const jobId = decodeURIComponent(url.pathname.slice("/jobs/".length));
      if (!/^[0-9a-f-]{36}$/i.test(jobId)) return json({ ok: false, error: "not_found" }, 404);
      const job = await this.ctx.storage.get("job:" + jobId);
      return job ? json({ ok: true, job }) : json({ ok: false, error: "not_found" }, 404);
    }

    return json({ ok: false, error: "not_found" }, 404);
  }
}

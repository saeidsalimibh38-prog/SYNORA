const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export class HubState {
  constructor(ctx) { this.ctx = ctx; }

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
        const previous = await txn.get("update:" + updateId);
        if (previous) return { duplicate: true, job: await txn.get("job:" + previous.jobId) || null };
        const now = Date.now();
        const job = {
          id: crypto.randomUUID(), updateId, chatId, ownerId, text,
          state: "received", dispatchState: "pending", provider: "manus",
          taskId: null, taskUrl: null, errorCode: null,
          createdAt: now, updatedAt: now
        };
        await txn.put("job:" + job.id, job);
        await txn.put("update:" + updateId, { jobId: job.id, createdAt: now });
        return { duplicate: false, job };
      });
      return json({ ok: true, ...result }, result.job ? 200 : 500);
    }

    const match = url.pathname.match(/^\/jobs\/([0-9a-f-]{36})(?:\/(claim|dispatch|failure))?$/i);
    if (match) {
      const jobId = match[1];
      const action = match[2] || "read";
      if (request.method === "GET" && action === "read") {
        const job = await this.ctx.storage.get("job:" + jobId);
        return job ? json({ ok: true, job }) : json({ ok: false, error: "not_found" }, 404);
      }
      if (request.method === "POST" && action === "claim") {
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return { found: false };
          if (job.dispatchState !== "pending") return { found: true, acquired: false, job };
          job.dispatchState = "dispatching";
          job.state = "dispatching";
          job.updatedAt = Date.now();
          await txn.put("job:" + jobId, job);
          return { found: true, acquired: true, job };
        });
        return json({ ok: result.found, ...result }, result.found ? 200 : 404);
      }
      if (request.method === "POST" && ["dispatch", "failure"].includes(action)) {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const job = await this.ctx.storage.get("job:" + jobId);
        if (!job) return json({ ok: false, error: "not_found" }, 404);
        if (action === "dispatch") {
          if (!input.taskId) return json({ ok: false, error: "missing_task_id" }, 400);
          job.taskId = String(input.taskId);
          job.taskUrl = input.taskUrl ? String(input.taskUrl) : null;
          job.dispatchState = "submitted";
          job.state = "running";
        } else {
          job.dispatchState = "failed";
          job.state = "error";
          job.errorCode = String(input.errorCode || "MANUS_SUBMISSION_FAILED");
        }
        job.updatedAt = Date.now();
        await this.ctx.storage.put("job:" + jobId, job);
        return json({ ok: true, job });
      }
    }
    return json({ ok: false, error: "not_found" }, 404);
  }
}

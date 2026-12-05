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
          state: "received", dispatchState: "pending", provider: "auto",
          taskId: null, taskUrl: null, githubIssueNumber: null, githubIssueUrl: null, errorCode: null, resultMessage: null,
          attachments: [], completionEventId: null,
          createdAt: now, updatedAt: now
        };
        await txn.put("job:" + job.id, job);
        await txn.put("update:" + updateId, { jobId: job.id, createdAt: now });
        return { duplicate: false, job };
      });
      return json({ ok: true, ...result }, result.job ? 200 : 500);
    }

    if (url.pathname === "/settings/provider") {
      if (request.method === "GET") {
        const provider = await this.ctx.storage.get("setting:provider");
        const mode = await this.ctx.storage.get("setting:mode");
        return json({ ok: true, provider: provider || "auto", mode: mode || "auto" });
      }
      if (request.method === "POST") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const provider = String(input.provider || "");
        const mode = String(input.mode || (provider === "auto" ? "auto" : "manual"));
        if (!["auto", "manus", "gemini", "openrouter"].includes(provider) || !["auto", "manual"].includes(mode)) {
          return json({ ok: false, error: "invalid_provider_setting" }, 400);
        }
        await this.ctx.storage.put("setting:provider", provider);
        await this.ctx.storage.put("setting:mode", mode);
        return json({ ok: true, provider, mode });
      }
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }

    const taskMatch = url.pathname.match(/^\/tasks\/([^/]+)$/);
    if (request.method === "GET" && taskMatch) {
      const jobId = await this.ctx.storage.get("task:" + decodeURIComponent(taskMatch[1]));
      if (!jobId) return json({ ok: false, error: "not_found" }, 404);
      const job = await this.ctx.storage.get("job:" + jobId);
      return job ? json({ ok: true, job }) : json({ ok: false, error: "not_found" }, 404);
    }

    const eventMatch = url.pathname.match(/^\/events\/([^/]+)\/(claim|done|release)$/);
    if (eventMatch) {
      const eventId = decodeURIComponent(eventMatch[1]);
      const action = eventMatch[2];
      if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
      if (action === "claim") {
        const result = await this.ctx.storage.transaction(async txn => {
          const key = "event:" + eventId;
          const previous = await txn.get(key);
          const now = Date.now();
          if (previous?.state === "done") return { acquired: false, done: true };
          if (previous?.state === "processing" && now - previous.claimedAt < 60000) {
            return { acquired: false, done: false };
          }
          await txn.put(key, { state: "processing", claimedAt: now });
          return { acquired: true, done: false };
        });
        return json({ ok: true, ...result });
      }
      const current = await this.ctx.storage.get("event:" + eventId);
      if (action === "done") {
        await this.ctx.storage.put("event:" + eventId, { state: "done", completedAt: Date.now() });
      } else if (current?.state === "processing") {
        await this.ctx.storage.delete("event:" + eventId);
      }
      return json({ ok: true });
    }

    const match = url.pathname.match(/^\/jobs\/([0-9a-f-]{36})(?:\/(claim|dispatch|bridge|failure|completion|waiting))?$/i);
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
      if (request.method === "POST" && ["dispatch", "bridge", "failure", "completion", "waiting"].includes(action)) {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return null;
          if (action === "bridge") {
            if (!Number.isSafeInteger(Number(input.issueNumber)) || typeof input.issueUrl !== "string" || !input.issueUrl.startsWith("https://github.com/")) return false;
            job.githubIssueNumber = Number(input.issueNumber);
            job.githubIssueUrl = input.issueUrl;
            job.dispatchState = "bridged";
            job.state = "waiting_review";
          } else if (action === "dispatch") {
            if (!input.taskId) return false;
            job.taskId = String(input.taskId);
            job.taskUrl = input.taskUrl ? String(input.taskUrl) : null;
            job.dispatchState = "submitted";
            job.state = "running";
            await txn.put("task:" + job.taskId, job.id);
          } else if (action === "failure") {
            job.dispatchState = "failed";
            job.state = "error";
            job.errorCode = String(input.errorCode || "MANUS_SUBMISSION_FAILED");
          } else if (action === "completion") {
            job.state = "completed";
            job.resultMessage = String(input.message || "");
            job.attachments = Array.isArray(input.attachments) ? input.attachments : [];
            job.completionEventId = String(input.eventId || "");
          } else {
            job.state = "waiting";
            job.resultMessage = String(input.message || "");
            job.questionOptions = Array.isArray(input.options) ? input.options : [];
          }
          job.updatedAt = Date.now();
          await txn.put("job:" + jobId, job);
          return job;
        });
        if (result === null) return json({ ok: false, error: "not_found" }, 404);
        if (result === false) return json({ ok: false, error: "missing_task_id" }, 400);
        return json({ ok: true, job: result });
      }
    }
    return json({ ok: false, error: "not_found" }, 404);
  }
}

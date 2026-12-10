import { isLedgerLookupRequest } from "./ledger-intent.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export class HubState {
  constructor(ctx) { this.ctx = ctx; }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/guardian" && request.method === "GET") {
      return json({ ok: true, report: (await this.ctx.storage.get("guardian:last")) || null });
    }
    if (url.pathname === "/guardian/monitor" && request.method === "POST") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      if (!input || !Number.isFinite(Number(input.checkedAt)) || !input.checks || typeof input.checks !== "object") {
        return json({ ok: false, error: "invalid_guardian_report" }, 400);
      }
      const report = {
        checkedAt: Number(input.checkedAt),
        status: input.status === "healthy" ? "healthy" : "degraded",
        repository: "saeidsalimibh38-prog/SYNORA",
        checks: input.checks,
        errors: Array.isArray(input.errors) ? input.errors.slice(0, 10).map(item => String(item).slice(0, 100)) : [],
        durationMs: Math.max(0, Math.min(120000, Number(input.durationMs) || 0))
      };
      const result = await this.ctx.storage.transaction(async txn => {
        const previousStatus = await txn.get("guardian:monitor:lastStatus") || null;
        let notification = null;
        if (report.status === "degraded" && previousStatus !== "degraded") notification = "degraded";
        if (report.status === "healthy" && previousStatus === "degraded") notification = "recovered";
        await txn.put("guardian:last", report);
        await txn.put("guardian:monitor:lastStatus", report.status);
        return { notification, previousStatus };
      });
      return json({ ok: true, stored: true, report, ...result });
    }
    if (url.pathname === "/guardian/auto-control" && request.method === "GET") {
      const control = await this.ctx.storage.get("guardian:auto:control") || { enabled: true, updatedAt: null };
      return json({ ok: true, control });
    }
    if (url.pathname === "/guardian/auto-control" && request.method === "POST") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      if (typeof input?.enabled !== "boolean") return json({ ok: false, error: "invalid_guardian_auto_control" }, 400);
      const control = { enabled: input.enabled, updatedAt: Date.now() };
      await this.ctx.storage.put("guardian:auto:control", control);
      return json({ ok: true, control });
    }
    if (url.pathname === "/guardian/auto-run" && request.method === "GET") {
      return json({ ok: true, latest: (await this.ctx.storage.get("guardian:auto:last")) || null,
        history: (await this.ctx.storage.get("guardian:auto:history")) || [] });
    }
    if (url.pathname === "/guardian/auto-run" && request.method === "POST") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      if (!input || !Number.isFinite(Number(input.attemptedAt)) || !["running", "completed", "failed", "skipped"].includes(input.status)) {
        return json({ ok: false, error: "invalid_guardian_auto_run" }, 400);
      }
      const record = {
        attemptedAt: Number(input.attemptedAt), finishedAt: Date.now(), status: input.status,
        reportStatus: ["healthy", "degraded"].includes(input.reportStatus) ? input.reportStatus : null,
        checkedAt: Number.isFinite(Number(input.checkedAt)) ? Number(input.checkedAt) : null,
        notification: ["degraded", "recovered"].includes(input.notification) ? input.notification : null,
        deliveryStatus: ["not_attempted", "not_required", "sent", "already_delivered", "failed"].includes(input.deliveryStatus) ? input.deliveryStatus : "not_attempted",
        errorCode: String(input.errorCode || "").slice(0, 120) || null
      };
      const history = await this.ctx.storage.get("guardian:auto:history") || [];
      history.push(record);
      await this.ctx.storage.put("guardian:auto:history", history.slice(-20));
      await this.ctx.storage.put("guardian:auto:last", record);
      return json({ ok: true, stored: true, record });
    }
    if (url.pathname === "/guardian" && request.method === "POST") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      if (!input || !Number.isFinite(Number(input.checkedAt)) || !input.checks || typeof input.checks !== "object") {
        return json({ ok: false, error: "invalid_guardian_report" }, 400);
      }
      const report = {
        checkedAt: Number(input.checkedAt),
        status: input.status === "healthy" ? "healthy" : "degraded",
        repository: "saeidsalimibh38-prog/SYNORA",
        checks: input.checks,
        errors: Array.isArray(input.errors) ? input.errors.slice(0, 10).map(item => String(item).slice(0, 100)) : [],
        durationMs: Math.max(0, Math.min(120000, Number(input.durationMs) || 0))
      };
      await this.ctx.storage.put("guardian:last", report);
      return json({ ok: true, stored: true, report });
    }
    const diagnosticMatch = url.pathname.match(/^\/diagnostics\/([^/]+)$/);
    if (diagnosticMatch) {
      const taskId = decodeURIComponent(diagnosticMatch[1]).slice(0, 160);
      const key = "diagnostics:" + taskId;
      if (request.method === "GET") return json({ ok: true, events: (await this.ctx.storage.get(key)) || [] });
      if (request.method === "POST") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const events = await this.ctx.storage.get(key) || [];
        const eventId = String(input.eventId || "");
        if (eventId && events.some(item => item.eventId === eventId)) return json({ ok: true, duplicate: true });
        events.push({
          eventId, eventType: String(input.eventType || "unknown").slice(0, 100),
          timestamp: input.timestamp || Date.now(),
          taskStatus: String(input.taskStatus || "").slice(0, 80),
          stopReason: String(input.stopReason || "").slice(0, 160),
          errorCode: String(input.errorCode || "").slice(0, 120),
          errorMessage: String(input.errorMessage || "").replace(/[\r\n]+/g, " ").slice(0, 500),
          requestId: String(input.requestId || "").slice(0, 120),
          toolName: String(input.toolName || "").slice(0, 120),
          attachments: Array.isArray(input.attachments) ? input.attachments.slice(0, 10) : []
        });
        await this.ctx.storage.put(key, events.slice(-30));
        return json({ ok: true, stored: true });
      }
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }


    const deliveryMatch = url.pathname.match(/^\/deliveries\/([^/]+)\/(claim|done|review)$/);
    if (deliveryMatch) {
      const deliveryId = decodeURIComponent(deliveryMatch[1]).slice(0, 240);
      const action = deliveryMatch[2];
      if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
      let input = {};
      if (action === "review" || (action === "done" && request.body)) {
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      }
      const result = await this.ctx.storage.transaction(async txn => {
        const key = "delivery:" + deliveryId;
        const previous = await txn.get(key);
        if (action === "claim") {
          const now = Date.now();
          if (previous) {
            // A Worker may terminate after Telegram accepted a send but before
            // the durable "done" write. Never resend that message automatically.
            if (previous.state === "sending" && now - Number(previous.claimedAt || now) >= 2 * 60 * 1000) {
              await txn.put(key, {
                state: "review", reviewedAt: now,
                detail: "Delivery lease expired; Telegram acceptance is uncertain."
              });
              return { acquired: false, state: "review", stale: true };
            }
            return { acquired: false, state: previous.state };
          }
          await txn.put(key, { state: "sending", claimedAt: now });
          return { acquired: true, state: "sending" };
        }
        if (!previous) return { updated: false, state: "missing" };
        if (previous.state === "done" || previous.state === "review") return { updated: false, state: previous.state };
        if (action === "done") {
          const raw = input.receipt && typeof input.receipt === "object" ? input.receipt : {};
          const messageId = Number(raw.messageId);
          const sizeBytes = Number(raw.sizeBytes);
          const receipt = {
            messageId: Number.isSafeInteger(messageId) && messageId > 0 ? messageId : null,
            chatId: String(raw.chatId || "").slice(0, 32) || null,
            kind: ["text", "document", "other"].includes(raw.kind) ? raw.kind : "other",
            fileName: Array.from(String(raw.fileName || "")).filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127).join("").slice(0, 120) || null,
            sizeBytes: Number.isSafeInteger(sizeBytes) && sizeBytes >= 0 ? sizeBytes : null,
            sha256: /^[a-f0-9]{64}$/i.test(String(raw.sha256 || "")) ? String(raw.sha256).toLowerCase() : null,
            mimeType: Array.from(String(raw.mimeType || "")).filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127).join("").slice(0, 120) || null
          };
          await txn.put(key, { state: "done", completedAt: Date.now(), receipt });
          return { updated: true, state: "done", receipt };
        }
        await txn.put(key, { state: "review", reviewedAt: Date.now(), detail: String(input.detail || "uncertain_delivery").slice(0, 180) });
        return { updated: true, state: "review" };
      });
      return json({ ok: true, ...result });
    }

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
          plan: input.plan && typeof input.plan === "object" ? input.plan : null,
          state: "received", dispatchState: "pending", provider: input.plan?.provider || "auto",
          taskId: null, taskUrl: null, githubIssueNumber: null, githubIssueUrl: null, errorCode: null, resultMessage: null,
          attachments: [], inputAttachments: Array.isArray(input.inputAttachments) ? input.inputAttachments.slice(0, 5).map(item => ({ fileName: String(item?.fileName || "attachment.bin").slice(0, 120), mimeType: String(item?.mimeType || "application/octet-stream").slice(0, 120), sizeBytes: Math.max(0, Math.min(15 * 1024 * 1024, Number(item?.sizeBytes) || 0)) })) : [],
          createdAt: now, updatedAt: now, lastProgressAt: now,
          startedAt: null, finishedAt: null, attemptCount: 0, completionEventId: null,
          lifecycle: [{ type: "received", at: now }]
        };
        await txn.put("job:" + job.id, job);
        await txn.put("update:" + updateId, { jobId: job.id, createdAt: now });
        return { duplicate: false, job };
      });
      return json({ ok: true, ...result }, result.job ? 200 : 500);
    }

    if (url.pathname === "/jobs/stale" && request.method === "GET") {
      const chatId = String(url.searchParams.get("chatId") || "");
      const ownerId = String(url.searchParams.get("ownerId") || "");
      if (!chatId || !ownerId) return json({ ok: false, error: "invalid_job_owner" }, 400);
      const now = Date.now();
      const stored = await this.ctx.storage.list({ prefix: "job:" });
      const jobs = [];
      for (const [, job] of stored) {
        if (!job || job.chatId !== chatId || job.ownerId !== ownerId) continue;
        const inferredWritebackPending = job.quality?.status === "warning"
          && Array.isArray(job.quality?.warnings)
          && job.quality.warnings.some(item => String(item).includes("synora-workspace"))
          && Array.isArray(job.attachments) && job.attachments.length > 0;
        const writebackPending = job.recoveryStatus === "writeback_pending" || inferredWritebackPending;
        if ((writebackPending || (["dispatching", "running", "verifying"].includes(job.state)
          && !["waiting", "review", "completed", "writeback_pending"].includes(job.recoveryStatus)))
          && now - Number(job.lastProgressAt || job.updatedAt || job.createdAt || now) >= 5 * 60 * 1000) {
          jobs.push({ id: job.id, state: job.state, provider: job.provider, taskId: job.taskId,
            recoveryStatus: writebackPending ? "writeback_pending" : job.recoveryStatus,
            createdAt: job.createdAt, updatedAt: job.updatedAt, lastProgressAt: job.lastProgressAt || job.updatedAt });
        }
      }
      jobs.sort((a, b) => Number(a.lastProgressAt || 0) - Number(b.lastProgressAt || 0));
      return json({ ok: true, jobs: jobs.slice(0, 20), checkedAt: now });
    }

    if (url.pathname === "/jobs/by-message" && request.method === "GET") {
      const chatId = String(url.searchParams.get("chatId") || "");
      const ownerId = String(url.searchParams.get("ownerId") || "");
      const messageId = Number(url.searchParams.get("messageId"));
      if (!chatId || !ownerId || !Number.isSafeInteger(messageId) || messageId <= 0) {
        return json({ ok: false, error: "invalid_message_reference" }, 400);
      }
      const matches = [];
      const pageSize = 1000;
      let startAfter;
      while (true) {
        const options = { prefix: "job:", limit: pageSize };
        if (startAfter) options.startAfter = startAfter;
        const page = await this.ctx.storage.list(options);
        for (const [key, job] of page) {
          if (!job || job.chatId !== chatId || job.ownerId !== ownerId) continue;
          let linked = Number(job.statusMessageId) === messageId;
          if (!linked) {
            const prefixes = ["delivery:provider:" + job.id + ":"];
            if (job.taskId) prefixes.push("delivery:manus:" + job.taskId + ":");
            for (const prefix of prefixes) {
              const receipts = await this.ctx.storage.list({ prefix });
              if ([...receipts.values()].some(record => record?.state === "done"
                && Number(record.receipt?.messageId) === messageId
                && (!record.receipt?.chatId || String(record.receipt.chatId) === chatId))) {
                linked = true;
                break;
              }
            }
          }
          if (linked) matches.push(job);
          startAfter = key;
        }
        if (page.size < pageSize) break;
      }
      matches.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      const job = matches[0] || null;
      return job ? json({ ok: true, job }) : json({ ok: false, error: "message_not_linked" }, 404);
    }

    if (url.pathname === "/jobs" && request.method === "GET") {
      const chatId = String(url.searchParams.get("chatId") || "");
      const ownerId = String(url.searchParams.get("ownerId") || "");
      if (!chatId || !ownerId) return json({ ok: false, error: "invalid_job_owner" }, 400);
      // Scan every page in Durable Object storage before filtering. The old
      // implementation silently searched only the newest 20 jobs, which could
      // hide an older exact-match Task and make Ledger lookups incomplete.
      const requestedFilename = String(url.searchParams.get("filename") || "").trim();
      if (requestedFilename && !/^[a-z0-9][a-z0-9_-]*\.zip$/i.test(requestedFilename)) {
        return json({ ok: false, error: "invalid_filename_filter" }, 400);
      }
      const filenameMatches = async job => {
        if (!requestedFilename) return true;
        // A Ledger lookup may quote the filename it is searching for. It is
        // never the original work request and must not match itself.
        if (isLedgerLookupRequest(job.text)) return false;
        const expected = requestedFilename.toLowerCase();
        // The user's intake text may describe the task without naming the
        // eventual artifact. Match either an explicit filename in that text
        // or an exact filename in a durable delivery receipt.
        if (String(job.text || "").toLowerCase().includes(expected)) return true;
        const prefixes = ["delivery:provider:" + job.id + ":"];
        if (job.taskId) prefixes.push("delivery:manus:" + job.taskId + ":");
        for (const prefix of prefixes) {
          const records = await this.ctx.storage.list({ prefix });
          for (const [, record] of records) {
            if (record?.state === "done"
              && String(record.receipt?.fileName || "").toLowerCase() === expected) return true;
          }
        }
        return false;
      };
      const pageSize = 1000;
      const jobs = [];
      let startAfter;
      while (true) {
        const options = { prefix: "job:", limit: pageSize };
        if (startAfter) options.startAfter = startAfter;
        const page = await this.ctx.storage.list(options);
        for (const [key, job] of page) {
          if (job && job.chatId === chatId && job.ownerId === ownerId
            && await filenameMatches(job)) jobs.push(job);
          startAfter = key;
        }
        if (page.size < pageSize) break;
      }
      jobs.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      return json({ ok: true, jobs, scannedAll: true });
    }

    if (url.pathname === "/projects/workspace/select" && request.method === "POST") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      const chatId = String(input.chatId || "");
      const ownerId = String(input.ownerId || "");
      const slug = String(input.projectId || "").trim().toLowerCase();
      const name = String(input.name || "").trim().slice(0, 100);
      if (!chatId || !ownerId) return json({ ok: false, error: "invalid_project_owner" }, 400);
      if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug) || !name) return json({ ok: false, error: "invalid_workspace_project" }, 400);
      const now = Date.now();
      const result = await this.ctx.storage.transaction(async txn => {
        const listKey = "projects:" + chatId + ":" + ownerId;
        const ids = await txn.get(listKey) || [];
        let project = null;
        let reused = false;
        for (const id of ids) {
          const candidate = await txn.get("project:" + id);
          if (candidate && candidate.chatId === chatId && candidate.ownerId === ownerId
            && candidate.workspaceRepo === "saeidsalimibh38-prog/SYNORA"
            && candidate.workspaceBranch === "synora-workspace"
            && candidate.workspaceProjectId === slug) {
            project = candidate;
            reused = true;
            break;
          }
        }
        if (!project) {
          project = {
            id: crypto.randomUUID(), chatId, ownerId, name,
            taskId: null, taskUrl: null, githubIssueNumber: null, githubIssueUrl: null,
            provider: "manus", model: null, conversation: [], lastAgent: "manus",
            state: "new", lastJobId: null,
            workspaceRepo: "saeidsalimibh38-prog/SYNORA",
            workspaceBranch: "synora-workspace",
            workspaceProjectId: slug,
            workspacePath: "experiments/" + slug + "/",
            createdAt: now, updatedAt: now
          };
          ids.unshift(project.id);
        } else {
          project.name = name;
          project.workspaceRepo = "saeidsalimibh38-prog/SYNORA";
          project.workspaceBranch = "synora-workspace";
          project.workspaceProjectId = slug;
          project.workspacePath = "experiments/" + slug + "/";
          project.updatedAt = now;
        }
        project.continuationArmed = true;
        await txn.put(listKey, ids.slice(0, 50));
        await txn.put("project:" + project.id, project);
        await txn.put("activeProject:" + chatId + ":" + ownerId, project.id);
        return { project, reused };
      });
      return json({ ok: true, ...result });
    }

    if (url.pathname === "/projects/new" && request.method === "POST") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      const chatId = String(input.chatId || "");
      const ownerId = String(input.ownerId || "");
      if (!chatId || !ownerId) return json({ ok: false, error: "invalid_project_owner" }, 400);
      const now = Date.now();
      const project = {
        id: crypto.randomUUID(), chatId, ownerId,
        name: String(input.name || "پروژه جدید").trim().slice(0, 100) || "پروژه جدید",
        description: "", lifecycleStatus: "active", lifecycleHistory: [], githubRepo: null, githubBranch: null, activityAt: now,
        taskId: null, taskUrl: null, githubIssueNumber: null, githubIssueUrl: null, provider: null, model: null, conversation: [], lastAgent: null, state: "new", lastJobId: null,
        createdAt: now, updatedAt: now
      };
      await this.ctx.storage.transaction(async txn => {
        const listKey = "projects:" + chatId + ":" + ownerId;
        const ids = await txn.get(listKey) || [];
        ids.unshift(project.id);
        await txn.put(listKey, ids.slice(0, 50));
        await txn.put("project:" + project.id, project);
        await txn.put("activeProject:" + chatId + ":" + ownerId, project.id);
      });
      return json({ ok: true, project });
    }

    if (url.pathname === "/projects/active" && request.method === "GET") {
      const chatId = String(url.searchParams.get("chatId") || "");
      const ownerId = String(url.searchParams.get("ownerId") || "");
      const id = await this.ctx.storage.get("activeProject:" + chatId + ":" + ownerId);
      const project = id ? await this.ctx.storage.get("project:" + id) : null;
      return json({ ok: true, project: project && project.chatId === chatId && project.ownerId === ownerId ? project : null });
    }

    if (url.pathname === "/projects" && request.method === "GET") {
      const chatId = String(url.searchParams.get("chatId") || "");
      const ownerId = String(url.searchParams.get("ownerId") || "");
      const ids = await this.ctx.storage.get("projects:" + chatId + ":" + ownerId) || [];
      const projects = [];
      for (const id of ids) {
        const project = await this.ctx.storage.get("project:" + id);
        if (project && project.chatId === chatId && project.ownerId === ownerId) projects.push(project);
      }
      return json({ ok: true, projects });
    }

    const projectMatch = url.pathname.match(/^\/projects\/([0-9a-f-]{36})(?:\/(select|bind|touch|delete|lifecycle|history))?$/i);
    if (projectMatch) {
      const projectId = projectMatch[1];
      const action = projectMatch[2] || "read";
      const project = await this.ctx.storage.get("project:" + projectId);
      if (!project) return json({ ok: false, error: "not_found" }, 404);
      if (action === "delete" && request.method === "POST") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        if (String(input.chatId) !== project.chatId || String(input.ownerId) !== project.ownerId) return json({ ok: false, error: "forbidden" }, 403);
        await this.ctx.storage.transaction(async txn => {
          const listKey = "projects:" + project.chatId + ":" + project.ownerId;
          const ids = await txn.get(listKey) || [];
          await txn.put(listKey, ids.filter(id => id !== project.id));
          const activeKey = "activeProject:" + project.chatId + ":" + project.ownerId;
          if (await txn.get(activeKey) === project.id) await txn.delete(activeKey);
          await txn.delete("project:" + project.id);
        });
        return json({ ok: true, deleted: true, preservedTaskId: project.taskId || null });
      }
      if (String(url.searchParams.get("chatId") || "") && (url.searchParams.get("chatId") !== project.chatId || url.searchParams.get("ownerId") !== project.ownerId)) return json({ ok: false, error: "forbidden" }, 403);
      if (request.method === "GET" && action === "read") return json({ ok: true, project });
      if (request.method === "GET" && action === "history") {
        const chatId = String(url.searchParams.get("chatId") || "");
        const ownerId = String(url.searchParams.get("ownerId") || "");
        if (!chatId || !ownerId || chatId !== project.chatId || ownerId !== project.ownerId) return json({ ok: false, error: "forbidden" }, 403);
        const jobs = [];
        const pageSize = 1000;
        let startAfter;
        while (true) {
          const options = { prefix: "job:", limit: pageSize };
          if (startAfter) options.startAfter = startAfter;
          const page = await this.ctx.storage.list(options);
          for (const [key, job] of page) {
            if (job && job.chatId === chatId && job.ownerId === ownerId
              && (job.projectId === project.id || job.id === project.lastJobId
                || (project.taskId && job.taskId === project.taskId))) {
              jobs.push({
                id: job.id, text: String(job.text || "").slice(0, 500),
                state: job.state || "unknown", provider: job.provider || null,
                createdAt: job.createdAt || null, updatedAt: job.updatedAt || null,
                finishedAt: job.finishedAt || null, resultMessage: String(job.resultMessage || "").slice(0, 3000),
                attachments: Array.isArray(job.attachments) ? job.attachments.slice(0, 10).map(item => ({
                  file_name: String(item.file_name || "").slice(0, 120),
                  url: String(item.url || "").slice(0, 500)
                })) : []
              });
            }
            startAfter = key;
          }
          if (page.size < pageSize) break;
        }
        jobs.sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0));
        return json({ ok: true, project: {
          id: project.id, name: project.name, description: project.description || "",
          lifecycleStatus: project.lifecycleStatus || "active", githubRepo: project.githubRepo || null,
          githubBranch: project.githubBranch || null, activityAt: project.activityAt || project.updatedAt || project.createdAt,
          lifecycleHistory: Array.isArray(project.lifecycleHistory) ? project.lifecycleHistory.slice(-30).reverse() : []
        }, jobs: jobs.slice(0, 20), conversation: Array.isArray(project.conversation) ? project.conversation.slice(-40) : [] });
      }
      if (request.method === "POST" && action === "lifecycle") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        if (String(input.chatId || "") !== project.chatId || String(input.ownerId || "") !== project.ownerId) return json({ ok: false, error: "forbidden" }, 403);
        const operation = String(input.operation || "");
        const now = Date.now();
        let event = null;
        if (operation === "rename") {
          const name = String(input.name || "").trim().slice(0, 100);
          if (!name) return json({ ok: false, error: "invalid_project_name" }, 400);
          project.name = name;
          event = { type: "renamed", at: now, detail: name };
        } else if (operation === "description") {
          if (typeof input.description !== "string" || input.description.trim().length > 1000) return json({ ok: false, error: "invalid_project_description" }, 400);
          project.description = input.description.trim();
          event = { type: "description_updated", at: now, detail: project.description.slice(0, 180) };
        } else if (operation === "pause" || operation === "resume") {
          project.lifecycleStatus = operation === "pause" ? "paused" : "active";
          project.pausedAt = operation === "pause" ? now : null;
          if (operation === "pause") project.continuationArmed = false;
          event = { type: operation, at: now, detail: operation === "pause" ? "Project paused in SYNORA; external Task was not stopped." : "Project resumed in SYNORA." };
        } else if (operation === "github_bind") {
          const repository = String(input.repository || "").trim();
          const branch = String(input.branch || "").trim();
          const projectPath = String(input.path || "").replace(/^\/+|\/+$/g, "").trim();
          const invalidBranch = !branch || branch.length > 200 || /[\s~^:?*\[\]\\]/.test(branch)
            || branch.includes("..") || branch.startsWith("/") || branch.endsWith("/") || branch.endsWith(".") || branch.endsWith(".lock");
          const invalidPath = projectPath.length > 300
            || (projectPath && projectPath.split("/").some(part => !part || part === "." || part === ".."))
            || /[\\\\?#]/.test(projectPath);
          if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)
            || repository.includes("..") || repository.startsWith(".") || invalidBranch || invalidPath) {
            return json({ ok: false, error: "invalid_github_reference" }, 400);
          }
          project.githubRepo = repository;
          project.githubBranch = branch;
          project.githubPath = projectPath;
          project.githubUrl = "https://github.com/" + repository + "/tree/" + branch.split("/").map(encodeURIComponent).join("/")
            + (projectPath ? "/" + projectPath.split("/").map(encodeURIComponent).join("/") : "");
          project.githubVerifiedAt = Number(input.verifiedAt) || null;
          project.githubDefaultBranch = String(input.defaultBranch || "").slice(0, 200) || null;
          event = { type: "github_bound", at: now, detail: repository + " · " + branch + (projectPath ? " · " + projectPath : "") };
        } else if (operation === "github_unbind") {
          project.githubRepo = null;
          project.githubBranch = null;
          project.githubPath = null;
          project.githubUrl = null;
          project.githubVerifiedAt = null;
          project.githubDefaultBranch = null;
          event = { type: "github_unbound", at: now, detail: "GitHub repository reference removed from project." };
        } else {
          return json({ ok: false, error: "unsupported_project_operation" }, 400);
        }
        project.lifecycleHistory = [...(Array.isArray(project.lifecycleHistory) ? project.lifecycleHistory : []), event].slice(-50);
        project.activityAt = now;
        project.updatedAt = now;
        await this.ctx.storage.put("project:" + project.id, project);
        return json({ ok: true, project, event });
      }
      if (request.method === "POST" && action === "select") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        if (String(input.chatId) !== project.chatId || String(input.ownerId) !== project.ownerId) return json({ ok: false, error: "forbidden" }, 403);
        project.continuationArmed = input.continueNext === true;
        project.updatedAt = Date.now();
        project.activityAt = project.updatedAt;

        await this.ctx.storage.put("project:" + project.id, project);
        await this.ctx.storage.put("activeProject:" + project.chatId + ":" + project.ownerId, project.id);
        return json({ ok: true, project });
      }
      if (request.method === "POST" && (action === "bind" || action === "touch")) {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        if (String(input.chatId || project.chatId) !== project.chatId || String(input.ownerId || project.ownerId) !== project.ownerId) return json({ ok: false, error: "forbidden" }, 403);
        if (action === "bind") {
          if (!input.taskId) return json({ ok: false, error: "missing_task_id" }, 400);
          project.taskId = String(input.taskId);
          project.provider = "manus";
          project.lastAgent = "manus";
          project.taskUrl = input.taskUrl ? String(input.taskUrl) : project.taskUrl;
          project.state = "running";
        } else {
          project.state = String(input.state || project.state);
          if (["manus", "gemini", "groq", "openrouter"].includes(String(input.provider || ""))) { project.provider = String(input.provider); project.lastAgent = String(input.provider); }
          if (input.model) project.model = String(input.model).slice(0, 160);
          if (Array.isArray(input.conversation)) project.conversation = input.conversation.slice(-40).map(item => ({ role: item?.role === "assistant" ? "assistant" : "user", content: String(item?.content || "").slice(0, 12000) }));
        }
        if (input.jobId) project.lastJobId = String(input.jobId);
        if (input.name) project.name = String(input.name).trim().slice(0, 100) || project.name;
        if (Number.isSafeInteger(Number(input.githubIssueNumber)) && Number(input.githubIssueNumber) > 0) project.githubIssueNumber = Number(input.githubIssueNumber);
        if (typeof input.githubIssueUrl === "string" && /^https:\/\/github\.com\//.test(input.githubIssueUrl)) project.githubIssueUrl = input.githubIssueUrl.slice(0, 500);
        if (typeof input.workspaceProjectId === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(input.workspaceProjectId)) {
          project.workspaceProjectId = input.workspaceProjectId;
          project.workspaceRepo = "saeidsalimibh38-prog/SYNORA";
          project.workspaceBranch = "synora-workspace";
          project.workspacePath = "experiments/" + input.workspaceProjectId + "/";
        }
        if (typeof input.workspaceLastTaskId === "string") project.workspaceLastTaskId = input.workspaceLastTaskId.slice(0, 100);
        project.updatedAt = Date.now();
        project.activityAt = project.updatedAt;
        await this.ctx.storage.put("project:" + project.id, project);
        if (input.taskId) await this.ctx.storage.put("task:" + String(input.taskId), String(input.jobId || project.lastJobId || ""));
        return json({ ok: true, project });
      }
      return json({ ok: false, error: "method_not_allowed" }, 405);
    }

    const followupMatch = url.pathname.match(/^\/jobs\/([0-9a-f-]{36})\/followup$/i);
    if (request.method === "POST" && followupMatch) {
      const jobId = followupMatch[1];
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
      const result = await this.ctx.storage.transaction(async txn => {
        const job = await txn.get("job:" + jobId);
        const project = await txn.get("project:" + String(input.projectId || ""));
        if (!job || !project || project.chatId !== job.chatId || project.ownerId !== job.ownerId || !project.taskId) return null;
        job.projectId = project.id;
        // A deliberate follow-up starts a new Manus run on the same task.
        // Clear the previous stop-event lock so its next completion is accepted.
        await txn.delete("event:manus-task-stop:" + String(project.taskId));
        job.taskId = project.taskId;
        job.taskUrl = project.taskUrl;
        job.provider = "manus";
        job.dispatchState = "submitted";
        job.state = "running";
        job.updatedAt = Date.now();
        project.lastJobId = job.id;
        project.state = "running";
        project.updatedAt = Date.now();
        project.activityAt = project.updatedAt;

        await txn.put("job:" + jobId, job);
        await txn.put("project:" + project.id, project);
        await txn.put("task:" + project.taskId, job.id);
        return { job, project };
      });
      return result ? json({ ok: true, ...result }) : json({ ok: false, error: "project_or_job_not_found" }, 404);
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
        if (!["auto", "manus", "gemini", "groq", "openrouter"].includes(provider) || !["auto", "manual"].includes(mode)) {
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
          if (previous?.state === "processing" && now - previous.claimedAt < 15 * 60 * 1000) {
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

    const match = url.pathname.match(/^\/jobs\/([0-9a-f-]{36})(?:\/(claim|progress|dispatch|bridge|failure|completion|waiting|verification|preverification|recovery|ledger|coordinator|correction))?$/i);
    if (match) {
      const jobId = match[1];
      const action = match[2] || "read";
      if (request.method === "GET" && action === "read") {
        const job = await this.ctx.storage.get("job:" + jobId);
        return job ? json({ ok: true, job }) : json({ ok: false, error: "not_found" }, 404);
      }
      if (request.method === "GET" && action === "ledger") {
        const chatId = String(url.searchParams.get("chatId") || "");
        const ownerId = String(url.searchParams.get("ownerId") || "");
        if (!chatId || !ownerId) return json({ ok: false, error: "invalid_job_owner" }, 400);
        const job = await this.ctx.storage.get("job:" + jobId);
        if (!job) return json({ ok: false, error: "not_found" }, 404);
        if (job.chatId !== chatId || job.ownerId !== ownerId) return json({ ok: false, error: "forbidden" }, 403);
        const expectedFilename = String(url.searchParams.get("filename") || "").trim();
        if (expectedFilename && !/^[a-z0-9][a-z0-9_-]*\.zip$/i.test(expectedFilename)) {
          return json({ ok: false, error: "invalid_filename_filter" }, 400);
        }
        if (expectedFilename) {
          const expected = expectedFilename.toLowerCase();
          let exactReceiptFound = false;
          const prefixes = ["delivery:provider:" + job.id + ":"];
          if (job.taskId) prefixes.push("delivery:manus:" + job.taskId + ":");
          for (const prefix of prefixes) {
            const records = await this.ctx.storage.list({ prefix });
            for (const [, record] of records) {
              if (record?.state === "done"
                && String(record.receipt?.fileName || "").toLowerCase() === expected) {
                exactReceiptFound = true;
                break;
              }
            }
            if (exactReceiptFound) break;
          }
          const mentionedInOriginalRequest = String(job.text || "").toLowerCase().includes(expected);
          if (!mentionedInOriginalRequest && !exactReceiptFound) {
            return json({ ok: false, error: "artifact_request_mismatch" }, 409);
          }
        }

        // Derive the task view from the canonical job and existing durable delivery claims.
        // No second ledger, receipt store, or index is created.
        const prefixes = ["delivery:provider:" + job.id + ":"];
        if (job.taskId) prefixes.push("delivery:manus:" + job.taskId + ":");
        const deliveries = [];
        for (const prefix of prefixes) {
          const stored = await this.ctx.storage.list({ prefix });
          for (const [key, record] of stored) {
            if (!record || typeof record !== "object") continue;
            deliveries.push({
              id: String(key).slice("delivery:".length),
              state: String(record.state || "unknown"),
              completedAt: Number(record.completedAt) || null,
              reviewedAt: Number(record.reviewedAt) || null,
              detail: record.detail ? String(record.detail).slice(0, 180) : null,
              receipt: record.receipt || null
            });
          }
        }
        deliveries.sort((a, b) => Number(a.completedAt || a.reviewedAt || 0) - Number(b.completedAt || b.reviewedAt || 0));
        return json({ ok: true, ledger: {
          jobId: job.id, state: job.state, dispatchState: job.dispatchState,
          originalRequest: String(job.text || ""),
          requestedFilename: expectedFilename || null,
          provider: job.provider, taskId: job.taskId, taskUrl: job.taskUrl,
          createdAt: job.createdAt, updatedAt: job.updatedAt, startedAt: job.startedAt, finishedAt: job.finishedAt,
          workflow: job.plan?.execution?.workflow || null,
          coordinator: job.plan?.execution?.coordinator || null,
          selfCorrection: job.selfCorrection || null,
          lifecycle: Array.isArray(job.lifecycle) ? job.lifecycle : [],
          // Quality Engine persists to the canonical job.quality field; expose
          // the legacy verification alias so existing Ledger clients keep working.
          preDeliveryQuality: job.preDeliveryQuality || null,
          verification: job.quality || job.verification || null,
          quality: job.quality || job.verification || null,
          deliveries: deliveries.slice(-50)
        } });
      }
      if (request.method === "POST" && action === "claim") {
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return { found: false };
          if (job.dispatchState !== "pending") return { found: true, acquired: false, job };
          const now = Date.now();
          job.dispatchState = "dispatching";
          job.state = "dispatching";
          job.startedAt = job.startedAt || now;
          job.lastProgressAt = now;
          job.attemptCount = Number(job.attemptCount || 0) + 1;
          job.updatedAt = now;
          job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "dispatching", at: now }].slice(-30);
          await txn.put("job:" + jobId, job);
          return { found: true, acquired: true, job };
        });
        return json({ ok: result.found, ...result }, result.found ? 200 : 404);
      }
      if (request.method === "POST" && action === "recovery") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return { found: false };
          const now = Date.now();
          if (input.action === "claim") {
            const inferredWritebackPending = job.quality?.status === "warning"
              && Array.isArray(job.quality?.warnings)
              && job.quality.warnings.some(item => String(item).includes("synora-workspace"))
              && Array.isArray(job.attachments) && job.attachments.length > 0;
            const writebackPending = job.recoveryStatus === "writeback_pending" || inferredWritebackPending;
            const manualErrorRecovery = input.force === true && ["error", "completed_with_errors"].includes(job.state)
              && job.provider === "manus" && Boolean(job.taskId);
            if ((!writebackPending && !manualErrorRecovery && !["dispatching", "running", "verifying"].includes(job.state))
              || job.recoveryStatus === "review"
              || (!manualErrorRecovery && now - Number(job.lastProgressAt || job.updatedAt || job.createdAt || now) < 5 * 60 * 1000)) return { found: true, acquired: false, job };
            if (writebackPending) job.recoveryStatus = "writeback_pending";
            if (job.recoveryLeaseUntil && Number(job.recoveryLeaseUntil) > now) return { found: true, acquired: false, job };
            job.recoveryLeaseUntil = now + 4 * 60 * 1000;
            job.recoveryAttempts = Number(job.recoveryAttempts || 0) + 1;
            job.lastRecoveryAt = now;
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "recovery_claimed", at: now }].slice(-30);
          } else if (["running", "waiting", "review", "completed", "writeback_pending"].includes(input.action)) {
            job.recoveryLeaseUntil = null;
            job.recoveryStatus = input.action;
            job.recoveryDetail = String(input.detail || "").slice(0, 300);
            if (["running", "waiting", "completed", "writeback_pending"].includes(input.action)) { job.lastProgressAt = now; job.updatedAt = now; }
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "recovery_" + input.action, at: now }].slice(-30);
          } else if (input.action === "release") {
            job.recoveryLeaseUntil = null;
          } else return { found: true, acquired: false, invalid: true, job };
          await txn.put("job:" + jobId, job);
          return { found: true, acquired: input.action === "claim", job };
        });
        return json({ ok: result.found, ...result }, result.found ? 200 : 404);
      }
      if (request.method === "POST" && action === "correction") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return { error: "not_found", status: 404 };
          const now = Date.now();
          job.selfCorrection = job.selfCorrection || { attempts: 0, status: "idle" };
          const correction = job.selfCorrection;
          correction.history = Array.isArray(correction.history) ? correction.history : [];
          if (input.action === "claim") {
            if (!["idle", "requested"].includes(correction.status) || correction.attempts >= 2) {
              return { acquired: false, correction };
            }
            correction.attempts += 1;
            correction.status = "sending";
            correction.startedAt = now;
            correction.updatedAt = now;
            const quality = input.quality && typeof input.quality === "object" ? input.quality : {};
            const currentArtifactEvidence = Array.isArray(quality.artifactEvidence) ? quality.artifactEvidence.slice(0, 10).map(item => ({
              attempt: correction.attempts,
              fileName: String(item?.fileName || "output").slice(0, 120),
              sha256: /^[a-f0-9]{64}$/i.test(String(item?.sha256 || "")) ? String(item.sha256).toLowerCase() : "",
              sizeBytes: Math.max(0, Math.min(15 * 1024 * 1024, Number(item?.sizeBytes) || 0)),
              verificationLevel: String(item?.verificationLevel || "unknown").slice(0, 60),
              contentReviewable: Boolean(item?.contentReviewable),
              contentReviewReason: String(item?.contentReviewReason || "").slice(0, 100),
              checks: item?.checks && typeof item.checks === "object"
                ? Object.fromEntries(Object.entries(item.checks).slice(0, 20).map(([key, value]) => [
                  String(key).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 60), Boolean(value)
                ]))
                : {}
            })) : [];
            const priorEvidence = Array.isArray(correction.stageEvidence) ? correction.stageEvidence : [];
            const evidenceByIdentity = new Map();
            for (const item of [...priorEvidence, ...currentArtifactEvidence]) {
              const identity = item.sha256 || (String(item.fileName || "").toLowerCase() + ":" + String(item.attempt || 0));
              evidenceByIdentity.set(identity, item);
            }
            correction.stageEvidence = [...evidenceByIdentity.values()].slice(-20);
            correction.lastQuality = {
              status: String(quality.status || "unknown"),
              warnings: Array.isArray(quality.warnings) ? quality.warnings.slice(0, 10).map(item => String(item).slice(0, 240)) : [],
              checks: quality.checks && typeof quality.checks === "object" ? quality.checks : {},
              checkedAt: Number(quality.checkedAt) || now,
              artifactEvidence: currentArtifactEvidence
            };
            correction.history.push({
              attempt: correction.attempts, status: "sending", at: now,
              quality: correction.lastQuality
            });
          } else if (input.action === "requested") {
            if (correction.status !== "sending") return { error: "correction_not_claimed", status: 409 };
            correction.status = "requested";
            correction.updatedAt = now;
            correction.sentAt = now;
            correction.detail = String(input.detail || "").slice(0, 500);
            const latest = correction.history[correction.history.length - 1];
            if (latest) Object.assign(latest, { status: "requested", sentAt: now, detail: correction.detail });
          } else if (input.action === "resolved") {
            if (correction.status !== "requested") return { error: "correction_not_pending", status: 409 };
            const quality = input.quality && typeof input.quality === "object" ? input.quality : null;
            if (quality?.status !== "passed") return { error: "correction_quality_not_passed", status: 409 };
            correction.status = "resolved";
            correction.resolvedAt = now;
            correction.updatedAt = now;
            correction.detail = "اصلاح در همان Task انجام شد و کنترل کیفیت مجدد موفق بود.";
            correction.finalQuality = {
              status: "passed",
              checkedAt: Number(quality.checkedAt) || now,
              checks: quality.checks && typeof quality.checks === "object" ? quality.checks : {},
              warnings: Array.isArray(quality.warnings) ? quality.warnings.slice(0, 10).map(item => String(item).slice(0, 200)) : [],
              expectedArtifacts: Boolean(quality.expectedArtifacts),
              receivedArtifacts: Math.max(0, Number(quality.receivedArtifacts) || 0),
              validatedArtifacts: Math.max(0, Number(quality.validatedArtifacts) || 0),
              archiveVerified: Boolean(quality.archiveVerified)
            };
            const latest = correction.history[correction.history.length - 1];
            if (latest) Object.assign(latest, { status: "resolved", resolvedAt: now, finalQuality: correction.finalQuality });
          } else if (input.action === "review") {
            correction.status = "review";
            correction.updatedAt = now;
            correction.reviewedAt = now;
            correction.detail = String(input.detail || "").slice(0, 500);
            correction.history.push({
              attempt: correction.attempts,
              status: "review",
              at: now,
              detail: correction.detail
            });
          } else return { error: "invalid_correction_action", status: 400 };
          correction.history = correction.history.slice(-6);
          job.updatedAt = now;
          job.lastProgressAt = now;
          job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), {
            type: "self_correction_" + correction.status, at: now, attempt: correction.attempts
          }].slice(-30);
          await txn.put("job:" + jobId, job);
          return { acquired: input.action === "claim", correction };
        });
        if (result.error) return json({ ok: false, error: result.error }, result.status);
        return json({ ok: true, acquired: Boolean(result.acquired), correction: result.correction });
      }
      if (request.method === "POST" && action === "coordinator") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return { error: "not_found", status: 404 };
          if (input.chatId != null && String(input.chatId) !== job.chatId) return { error: "forbidden", status: 403 };
          if (input.ownerId != null && String(input.ownerId) !== job.ownerId) return { error: "forbidden", status: 403 };
          const coordinator = job.plan?.execution?.coordinator;
          if (!coordinator || !Array.isArray(coordinator.tasks)) return { error: "coordinator_not_found", status: 409 };
          const taskId = String(input.taskId || "");
          const nextStatus = String(input.status || "");
          const allowed = ["planned", "running", "waiting", "completed", "blocked", "skipped"];
          if (!taskId || !allowed.includes(nextStatus)) return { error: "invalid_coordinator_transition", status: 400 };
          const task = coordinator.tasks.find(item => item.id === taskId);
          if (!task) return { error: "coordinator_task_not_found", status: 404 };
          if (task.status === nextStatus) return { job, unchanged: true };
          const terminal = ["completed", "blocked", "skipped"];
          if (terminal.includes(task.status)) return { error: "coordinator_task_terminal", status: 409 };
          if (nextStatus === "running" || nextStatus === "completed") {
            const dependencies = Array.isArray(task.dependencies) ? task.dependencies : [];
            const unmet = dependencies.filter(id => !coordinator.tasks.some(item => item.id === id && ["completed", "skipped"].includes(item.status)));
            if (unmet.length) return { error: "coordinator_dependencies_unmet", status: 409, unmet };
          }
          const transitions = {
            planned: ["running", "waiting", "blocked", "skipped"],
            running: ["waiting", "completed", "blocked", "skipped"],
            waiting: ["running", "blocked"]
          };
          if (!(transitions[task.status] || []).includes(nextStatus)) return { error: "invalid_coordinator_transition", status: 409 };
          const now = Date.now();
          task.status = nextStatus;
          task.detail = String(input.detail || "").slice(0, 500) || null;
          if (input.output !== undefined) task.output = String(input.output || "").slice(0, 8000);
          if (nextStatus === "running") task.startedAt = task.startedAt || now;
          if (terminal.includes(nextStatus)) task.completedAt = now;
          coordinator.updatedAt = now;
          const allDone = coordinator.tasks.every(item => ["completed", "skipped"].includes(item.status));
          const hasBlocked = coordinator.tasks.some(item => item.status === "blocked");
          const hasWaiting = coordinator.tasks.some(item => item.status === "waiting");
          coordinator.status = hasBlocked ? "blocked" : allDone ? "completed" : hasWaiting ? "waiting" : "running";
          job.updatedAt = now;
          job.lastProgressAt = now;
          job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), {
            type: "coordinator_task", at: now, taskId, status: nextStatus
          }].slice(-30);
          await txn.put("job:" + jobId, job);
          return { job };
        });
        if (result.error) return json({ ok: false, error: result.error, unmet: result.unmet || [] }, result.status);
        return json({ ok: true, job: result.job, unchanged: Boolean(result.unchanged) });
      }
      if (request.method === "POST" && action === "progress") {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const job = await this.ctx.storage.get("job:" + jobId);
        if (!job) return json({ ok: false, error: "not_found" }, 404);
        if (input.statusMessageId !== undefined) job.statusMessageId = Number(input.statusMessageId);
        if (input.statusText !== undefined) job.statusText = String(input.statusText).slice(0, 3900);
        const now = Date.now();
        if (input.executionStep && typeof input.executionStep === "object") {
          const stepId = String(input.executionStep.id || "");
          const stepStatus = String(input.executionStep.status || "");
          const allowedStatuses = ["planned", "running", "waiting", "completed", "blocked", "skipped"];
          const steps = job.plan?.execution?.workflow?.steps;
          if (!stepId || !allowedStatuses.includes(stepStatus) || !Array.isArray(steps)) {
            return json({ ok: false, error: "invalid_execution_step" }, 400);
          }
          const step = steps.find(item => item.id === stepId);
          if (!step) return json({ ok: false, error: "execution_step_not_found" }, 404);
          step.status = stepStatus;
          if (stepStatus === "running") step.startedAt = step.startedAt || now;
          if (["completed", "blocked", "skipped"].includes(stepStatus)) step.completedAt = now;
          if (input.executionStep.detail !== undefined) step.detail = String(input.executionStep.detail).slice(0, 500);
          const workflow = job.plan.execution.workflow;
          workflow.updatedAt = now;
          workflow.currentStepId = stepStatus === "completed"
            ? (steps.find(item => item.order > step.order && !["completed", "skipped"].includes(item.status))?.id || null)
            : stepId;
          workflow.status = steps.some(item => item.status === "blocked") ? "blocked"
            : steps.some(item => item.status === "waiting") ? "waiting"
            : steps.every(item => ["completed", "skipped"].includes(item.status)) ? "completed"
            : "running";
          job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), {
            type: "execution_step", at: now, stepId, status: stepStatus,
            detail: String(input.executionStep.detail || "").slice(0, 180)
          }].slice(-30);
        }
        job.updatedAt = now;
        job.lastProgressAt = now;
        job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "progress", at: now, statusText: String(input.statusText || "").slice(0, 240) }].slice(-30);
        await this.ctx.storage.put("job:" + jobId, job);
        return json({ ok: true, job });
      }
      if (request.method === "POST" && ["dispatch", "bridge", "failure", "completion", "waiting", "verification", "preverification"].includes(action)) {
        let input;
        try { input = await request.json(); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
        const result = await this.ctx.storage.transaction(async txn => {
          const job = await txn.get("job:" + jobId);
          if (!job) return null;
          const now = Date.now();
          const terminal = ["completed", "completed_with_warnings", "completed_with_errors", "error", "cancelled"].includes(job.state);
          if (action === "completion" && input.eventId && job.completionEventId === String(input.eventId)) return { ...job, duplicateCompletion: true };
          if (terminal && ["completion", "failure", "waiting"].includes(action)) return { ...job, ignoredTerminalUpdate: true };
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
            job.projectId = input.projectId ? String(input.projectId) : null;
            job.dispatchState = "submitted";
            job.state = "running";
            job.startedAt = job.startedAt || now;
            job.lastProgressAt = now;
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "submitted", at: now, provider: job.provider }].slice(-30);
            await txn.put("task:" + job.taskId, job.id);
            if (job.projectId) {
              const project = await txn.get("project:" + job.projectId);
              if (project && project.chatId === job.chatId && project.ownerId === job.ownerId) {
                project.taskId = job.taskId;
                project.provider = "manus";
                project.lastAgent = "manus";
                project.taskUrl = job.taskUrl;
                project.lastJobId = job.id;
                project.state = "running";
                if (project.name === "پروژه جدید") project.name = String(input.projectName || job.text).replace(/\s+/g, " ").slice(0, 70);
                project.updatedAt = Date.now();
                project.activityAt = project.updatedAt;

                await txn.put("project:" + project.id, project);
              }
            }
          } else if (action === "failure") {
            job.dispatchState = "failed";
            job.state = "error";
            job.errorCode = String(input.errorCode || "MANUS_SUBMISSION_FAILED");
            job.errorMessage = String(input.errorMessage || "").replace(/[\r\n]+/g, " ").slice(0, 500) || null;
            job.finishedAt = now;
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), {
              type: "failed", at: now, code: job.errorCode, detail: job.errorMessage
            }].slice(-30);
          } else if (action === "completion") {
            // Agent completion is not final job completion. Keep the job
            // recoverable until quality, persistence and delivery are verified.
            job.state = "verifying";
            job.agentCompletedAt = now;
            job.resultMessage = String(input.message || "");
            job.provider = String(input.provider || job.provider || "unknown").slice(0, 80);
            job.model = input.model ? String(input.model).slice(0, 160) : null;
            job.attachments = Array.isArray(input.attachments) ? input.attachments : [];
            if (input.projectId) job.projectId = String(input.projectId);
            job.completionEventId = String(input.eventId || "");
            job.finishedAt = null;
            job.lastProgressAt = now;
            // Completion can arrive through several paths (Manus webhook,
            // GitHub bridge delivery, or recovery). Close the execute step
            // centrally so no delivery path can leave it stuck as "running".
            const workflow = job.plan?.execution?.workflow;
            const steps = workflow?.steps;
            const executeStep = Array.isArray(steps) ? steps.find(item => item.id === "execute") : null;
            if (executeStep && !["completed", "skipped"].includes(executeStep.status)) {
              executeStep.status = "completed";
              executeStep.completedAt = now;
              executeStep.detail = "نتیجه اجرای عامل دریافت و در Task ثبت شد.";
              workflow.updatedAt = now;
              workflow.currentStepId = steps.find(item =>
                Number(item.order) > Number(executeStep.order)
                && !["completed", "skipped"].includes(item.status))?.id || null;
              workflow.status = steps.some(item => item.status === "blocked") ? "blocked"
                : steps.some(item => item.status === "waiting") ? "waiting"
                : steps.every(item => ["completed", "skipped"].includes(item.status)) ? "completed"
                : "running";
              job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), {
                type: "execution_step", at: now, stepId: "execute", status: "completed",
                detail: executeStep.detail
              }].slice(-30);
            }
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "completed", at: now, eventId: job.completionEventId || null }].slice(-30);
          } else if (action === "preverification") {
            const status = ["passed", "warning", "failed"].includes(input.status) ? input.status : "warning";
            job.preDeliveryQuality = {
              ...input,
              status,
              checkedAt: Number(input.checkedAt) || now,
              warnings: Array.isArray(input.warnings) ? input.warnings.slice(0, 10).map(item => String(item).slice(0, 240)) : [],
              checks: input.checks && typeof input.checks === "object"
                ? Object.fromEntries(Object.entries(input.checks).slice(0, 30).map(([key, value]) => [
                  String(key).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 60), Boolean(value)
                ]))
                : {}
            };
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), {
              type: "pre_delivery_quality", at: now, quality: status,
              warnings: job.preDeliveryQuality.warnings
            }].slice(-30);
          } else if (action === "verification") {
            const status = ["passed", "warning", "failed", "reviewed", "unverified"].includes(input.status) ? input.status : "warning";
            const independentReview = input.independentReview && typeof input.independentReview === "object" ? {
              status: ["completed", "skipped", "not_run", "not_required", "failed"].includes(String(input.independentReview.status))
                ? String(input.independentReview.status) : "not_run",
              provider: String(input.independentReview.provider || "").slice(0, 80),
              model: String(input.independentReview.model || "").slice(0, 120),
              output: String(input.independentReview.output || "").slice(0, 5000),
              detail: String(input.independentReview.detail || "").slice(0, 300)
            } : null;
            job.quality = {
              kind: String(input.kind || "artifact_quality").slice(0, 40),
              verificationLevel: String(input.verificationLevel || "").slice(0, 60),
              independentReview,
              status,
              checkedAt: Number(input.checkedAt) || Date.now(),
              expectedArtifacts: Boolean(input.expectedArtifacts),
              receivedArtifacts: Math.max(0, Math.min(10, Number(input.receivedArtifacts) || 0)),
              validatedArtifacts: Math.max(0, Math.min(10, Number(input.validatedArtifacts) || 0)),
              archiveVerified: Boolean(input.archiveVerified),
              telegramDelivered: Math.max(0, Math.min(10, Number(input.telegramDelivered) || 0)),
              artifactError: String(input.artifactError || "").slice(0, 180) || null,
              artifactReview: input.artifactReview && typeof input.artifactReview === "object" ? {
                status: String(input.artifactReview.status || "not_run").slice(0, 40),
                decision: String(input.artifactReview.decision || "").slice(0, 40),
                provider: String(input.artifactReview.provider || "").slice(0, 80),
                model: String(input.artifactReview.model || "").slice(0, 120),
                summary: String(input.artifactReview.summary || "").slice(0, 800),
                findings: Array.isArray(input.artifactReview.findings) ? input.artifactReview.findings.slice(0, 10).map(item => ({
                  file: String(item?.file || "output").slice(0, 120),
                  severity: String(item?.severity || "unknown").slice(0, 20),
                  issue: String(item?.issue || "").slice(0, 300),
                  requiredChange: String(item?.requiredChange || "").slice(0, 300)
                })) : [],
                output: String(input.artifactReview.output || "").slice(0, 5000)
              } : null,
              artifactEvidence: Array.isArray(input.artifactEvidence) ? input.artifactEvidence.slice(0, 10).map(item => ({
                fileName: String(item?.fileName || "output").slice(0, 120),
                sha256: String(item?.sha256 || "").slice(0, 64),
                sizeBytes: Math.max(0, Math.min(15 * 1024 * 1024, Number(item?.sizeBytes) || 0)),
                verificationLevel: String(item?.verificationLevel || "unknown").slice(0, 60),
                contentReviewable: Boolean(item?.contentReviewable),
                contentReviewReason: String(item?.contentReviewReason || "").slice(0, 100),
                checks: item?.checks && typeof item.checks === "object"
                  ? Object.fromEntries(Object.entries(item.checks).slice(0, 20).map(([key, value]) => [
                    String(key).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 60), Boolean(value)
                  ]))
                  : {}
              })) : [],
              deliveryFailures: Array.isArray(input.deliveryFailures) ? input.deliveryFailures.slice(0, 10).map(item => ({
                fileName: String(item?.fileName || "output").slice(0, 120),
                reason: String(item?.reason || "unknown").slice(0, 180)
              })) : [],
              checks: input.checks && typeof input.checks === "object"
                ? Object.fromEntries(Object.entries(input.checks).slice(0, 20).map(([key, value]) => [
                  String(key).replace(/[^a-zA-Z0-9_]/g, "").slice(0, 60), Boolean(value)
                ]))
                : {},
              warnings: Array.isArray(input.warnings) ? input.warnings.slice(0, 10).map(item => String(item).slice(0, 240)) : [],
              workspaceWriteback: input.workspaceWriteback && typeof input.workspaceWriteback === "object" ? {
                status: String(input.workspaceWriteback.status || "").slice(0, 40),
                branch: String(input.workspaceWriteback.branch || "").slice(0, 100),
                projectPath: String(input.workspaceWriteback.projectPath || "").slice(0, 200),
                commit: String(input.workspaceWriteback.commit || "").slice(0, 64)
              } : null
            };
            job.state = status === "passed" ? "completed" : status === "failed" ? "completed_with_errors" : "completed_with_warnings";
            job.finishedAt = now;
            job.callbackFailureCount = 0;
            job.lastProgressAt = now;
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "verified", at: now, quality: status }].slice(-30);
          } else {
            job.state = "waiting";
            job.resultMessage = String(input.message || "");
            job.questionOptions = Array.isArray(input.options) ? input.options : [];
            job.lastProgressAt = now;
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "waiting", at: now }].slice(-30);
          }
          job.updatedAt = now;
          if (action === "bridge") {
            job.lastProgressAt = now;
            job.lifecycle = [...(Array.isArray(job.lifecycle) ? job.lifecycle : []), { type: "bridged", at: now }].slice(-30);
          }
          if (job.projectId && ["completion", "waiting", "failure", "verification"].includes(action)) {
            const project = await txn.get("project:" + job.projectId);
            if (project && project.chatId === job.chatId && project.ownerId === job.ownerId) {
              project.state = action === "completion" ? "verifying" : action === "waiting" ? "waiting" : action === "verification" ? (job.quality.status === "passed" ? "completed" : job.quality.status === "failed" ? "completed_with_errors" : "completed_with_warnings") : "error";
              if (action === "completion") {
                project.provider = job.provider;
                project.lastAgent = job.provider;
                project.model = job.model;
              }
              project.lastJobId = job.id;
              project.updatedAt = Date.now();
              project.activityAt = project.updatedAt;

              await txn.put("project:" + project.id, project);
            }
          }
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

// Telegram inbox relay: GitHub is the auditable handoff between ChatGPT review and Manus execution.
import { validateArtifact } from "./artifact-validation.js";
const REPOSITORY = "saeidsalimibh38-prog/SYNORA";

function bridgeError(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

export async function createTelegramInboxIssue(env, { job, chatId, ownerId, text }) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    throw bridgeError("GITHUB_BRIDGE_NOT_CONFIGURED");
  }
  const prompt = String(text || "").trim();
  if (!prompt || prompt.length > 12000) throw bridgeError("INVALID_GITHUB_BRIDGE_REQUEST");
  const title = "[SYNORA-INBOX] [GITHUB-BRIDGE] " + prompt.replace(/\s+/g, " ").slice(0, 125);
  const body = [
    "<!-- SYNORA_TELEGRAM_INBOX -->",
    "<!-- SYNORA_TELEGRAM_CHAT_ID:" + String(chatId) + " -->",
    "<!-- SYNORA_JOB_ID:" + String(job?.id || "") + " -->",
    "",
    "🔗 ROUTE: SYNORA_GITHUB_BRIDGE",
    "درخواست از گروه خصوصی SYNORA ثبت شده و از مسیر اختصاصی پل GitHub وارد شده است.",
    "شناسه کاربر تلگرام: " + String(ownerId || "unknown"),
    "شناسه درخواست SYNORA: " + String(job?.id || "unknown"),
    "",
    "## درخواست کاربر",
    prompt,
    "",
    "## گردش کار",
    "این Issue ابتدا فقط صندوق ورودی و محل بررسی درخواست است؛ تا قبل از تأیید صریح مالک اجرا نمی‌شود.",
    "ChatGPT باید درخواست را بررسی کند، ابهام‌های مسدودکننده را روشن کند و طرح اجرا، خروجی‌های مورد انتظار و معیارهای پذیرش را در Comment ثبت کند.",
    "پس از بررسی طرح، مالک مخزن باید دقیقاً یک Comment با متن /approve ثبت کند. فقط همین تأیید انسانی، مسیر اجرای Preview را فعال می‌کند.",
    "گردش کار تأییدشده با نشانگر اجرایی SYNORA و برچسب SYNORA-APPROVED به پل Manus در محیط Preview تحویل می‌شود؛ Production و وب‌هوک ربات اصلی هدف این گردش کار نیستند.",
    "نتیجه نهایی Manus فعلاً در همین Issue ثبت می‌شود؛ اتصال callback برای بازگرداندن نتیجه و فایل‌ها به تلگرام در مرحله بعدی انجام خواهد شد."
  ].join("\n");

  const response = await fetch("https://api.github.com/repos/" + REPOSITORY + "/issues", {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: "Bearer " + token.trim(),
      "content-type": "application/json",
      "user-agent": "SYNORA-Telegram-Hub",
      "x-github-api-version": "2022-11-28"
    },
    body: JSON.stringify({ title, body }),
    signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Number.isSafeInteger(Number(data.number)) || typeof data.html_url !== "string") {
    throw bridgeError("GITHUB_ISSUE_CREATE_FAILED", response.status);
  }
  return { number: Number(data.number), url: data.html_url };
}



// A single GitHub Issue is the durable, auditable thread for each Telegram project.
export async function appendTelegramProjectIssueUpdate(env, { project, job, chatId, ownerId, text }) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) throw bridgeError("GITHUB_PROJECTS_NOT_CONFIGURED");
  if (!project?.id) throw bridgeError("GITHUB_PROJECT_ID_MISSING");
  const headers = {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token.trim(),
    "user-agent": "SYNORA-Telegram-Hub",
    "x-github-api-version": "2022-11-28"
  };
  let issueNumber = Number(project.githubIssueNumber) || null;
  let issueUrl = typeof project.githubIssueUrl === "string" ? project.githubIssueUrl : null;
  const projectMarker = "<!-- SYNORA_PROJECT_ID:" + project.id + " -->";

  if (!issueNumber) {
    // Recover a previously-created Issue if the original create response was lost.
    const search = new URL("https://api.github.com/search/issues");
    search.searchParams.set("q", "repo:" + REPOSITORY + " is:issue " + project.id);
    const lookup = await fetch(search, { headers, signal: AbortSignal.timeout(12000) });
    const found = await lookup.json().catch(() => ({}));
    if (!lookup.ok || !Array.isArray(found.items)) throw bridgeError("GITHUB_PROJECT_ISSUE_LOOKUP_FAILED", lookup.status);
    const match = found.items.find(item => String(item.body || "").includes(projectMarker));
    if (match) {
      issueNumber = Number(match.number);
      issueUrl = match.html_url;
    } else {
      const title = "[SYNORA-PROJECT] " + String(project.name || "پروژه").replace(/\\s+/g, " ").slice(0, 100);
      const body = [
        projectMarker,
        "<!-- SYNORA_TELEGRAM_CHAT_ID:" + String(chatId) + " -->",
        "<!-- SYNORA_TELEGRAM_OWNER_ID:" + String(ownerId) + " -->",
        "",
        "# پروژه SYNORA",
        "این Issue اصلی و ثابت پروژه است. درخواست‌های بعدی باید به‌صورت Comment در همین گفتگو ثبت شوند.",
        "",
        "شناسه فضای کاری SYNORA: " + project.id,
        "مخزن: " + REPOSITORY,
        "",
        "## درخواست آغازین",
        String(text || "").trim().slice(0, 12000)
      ].join("\\n");
      const created = await fetch("https://api.github.com/repos/" + REPOSITORY + "/issues", {
        method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ title, body }),
        signal: AbortSignal.timeout(15000)
      });
      const data = await created.json().catch(() => ({}));
      if (!created.ok || !Number.isSafeInteger(Number(data.number)) || typeof data.html_url !== "string") {
        throw bridgeError("GITHUB_PROJECT_ISSUE_CREATE_FAILED", created.status);
      }
      issueNumber = Number(data.number);
      issueUrl = data.html_url;
    }
  } else {
    const marker = "<!-- SYNORA_JOB_ID:" + String(job?.id || "") + " -->";
    const commentsResponse = await fetch("https://api.github.com/repos/" + REPOSITORY + "/issues/" + issueNumber + "/comments?per_page=100", {
      headers, signal: AbortSignal.timeout(12000)
    });
    const comments = await commentsResponse.json().catch(() => []);
    if (!commentsResponse.ok || !Array.isArray(comments)) throw bridgeError("GITHUB_PROJECT_COMMENTS_LOOKUP_FAILED", commentsResponse.status);
    const alreadyAdded = comments.some(comment => String(comment.body || "").includes(marker));
    if (!alreadyAdded) {
      const commentBody = [
        marker,
        "## ادامه پروژه از SYNORA",
        "شناسه درخواست: " + String(job?.id || "نامشخص"),
        "شناسه کاربر تلگرام: " + String(ownerId || "unknown"),
        "",
        String(text || "").trim().slice(0, 12000)
      ].join("\\n");
      const posted = await fetch("https://api.github.com/repos/" + REPOSITORY + "/issues/" + issueNumber + "/comments", {
        method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ body: commentBody }),
        signal: AbortSignal.timeout(15000)
      });
      if (!posted.ok) throw bridgeError("GITHUB_PROJECT_COMMENT_FAILED", posted.status);
    }
  }
  return { githubIssueNumber: issueNumber, githubIssueUrl: issueUrl };
}

export async function closeTelegramProjectIssue(env, issueNumber) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) throw bridgeError("GITHUB_PROJECTS_NOT_CONFIGURED");
  const response = await fetch("https://api.github.com/repos/" + REPOSITORY + "/issues/" + Number(issueNumber), {
    method: "PATCH",
    headers: {
      accept: "application/vnd.github+json", authorization: "Bearer " + token.trim(),
      "content-type": "application/json", "user-agent": "SYNORA-Telegram-Hub",
      "x-github-api-version": "2022-11-28"
    },
    body: JSON.stringify({ state: "closed", state_reason: "not_planned" }),
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw bridgeError("GITHUB_PROJECT_ISSUE_CLOSE_FAILED", response.status);
  return true;
}


function safeArtifactName(value) {
  const name = String(value || "manus-output.bin")
    .normalize("NFKC")
    .replace(/[\\/\\\\]/g, "-")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return name && name !== "." && name !== ".." ? name : "manus-output.bin";
}

async function gitBlobSha(bytes) {
  const header = new TextEncoder().encode("blob " + bytes.length + "\0");
  const payload = new Uint8Array(header.length + bytes.length);
  payload.set(header);
  payload.set(bytes, header.length);
  const digest = await crypto.subtle.digest("SHA-1", payload);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

/**
 * Downloads signed Manus task outputs and commits their bytes to the repository.
 * Only HTTPS URLs from a signature-verified Manus webhook are accepted.
 */

/**
 * Lists previously archived Manus outputs from the requested Preview branch.
 * This is read-only and never contacts Manus or creates a task.
 */
export async function listManusTaskArtifactsFromGitHub(env, taskId, branch) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    throw bridgeError("GITHUB_ARTIFACT_TOKEN_NOT_CONFIGURED");
  }
  const safeTaskId = String(taskId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(safeTaskId)) {
    throw bridgeError("INVALID_MANUS_TASK_ID");
  }
  const safeBranch = String(branch || "").trim();
  if (!safeBranch || safeBranch.length > 200) throw bridgeError("GITHUB_ARCHIVE_BRANCH_INVALID");
  const path = "artifacts/manus/" + safeTaskId;
  const url = "https://api.github.com/repos/" + REPOSITORY + "/contents/" + path
    + "?ref=" + encodeURIComponent(safeBranch);
  const response = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: "Bearer " + token.trim(),
      "user-agent": "SYNORA-Manus-Artifact-Relay",
      "x-github-api-version": "2022-11-28"
    },
    signal: AbortSignal.timeout(15000)
  });
  if (response.status === 404) return [];
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data)) {
    throw bridgeError(response.status === 401 || response.status === 403
      ? "GITHUB_ARTIFACT_PERMISSION_DENIED"
      : "GITHUB_ARCHIVE_LIST_FAILED", response.status);
  }
  return data
    .filter(item => item?.type === "file" && typeof item.name === "string"
      && !item.name.startsWith("ZIP_REQUESTED")
      && typeof item.path === "string" && item.path.startsWith(path + "/")
      && typeof item.html_url === "string")
    .slice(0, 20)
    .map(item => ({
      file_name: item.name,
      path: item.path,
      size_bytes: Number(item.size) || 0,
      url: item.html_url,
      download_url: typeof item.download_url === "string" ? item.download_url : null,
      githubBlobSha: typeof item.sha === "string" ? item.sha : null
    }));
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, Number(limit) || 1), items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function saveManusAttachmentsToGitHub(env, taskId, attachments, branch = null) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) throw bridgeError("GITHUB_ARTIFACT_TOKEN_NOT_CONFIGURED");
  const safeTaskId = String(taskId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 100);
  if (!safeTaskId) throw bridgeError("INVALID_MANUS_TASK_ID");
  const items = Array.isArray(attachments) ? attachments.slice(0, 10) : [];
  const saved = [];
  const downloadedByName = new Map();
  let totalBytes = 0;

  const saved = await mapWithConcurrency(items, 3, async (rawItem, index) => {
    const item = rawItem || {};
    const filename = safeArtifactName(item.file_name || item.filename);
    try {
      let downloadUrl;
      try { downloadUrl = new URL(String(item.url || "")); }
      catch { throw bridgeError("MANUS_ATTACHMENT_URL_INVALID"); }
      if (downloadUrl.protocol !== "https:" || downloadUrl.username || downloadUrl.password) throw bridgeError("MANUS_ATTACHMENT_URL_INVALID");
      const declaredSize = Number(item.size_bytes || 0);
      if (declaredSize > 15 * 1024 * 1024) throw bridgeError("MANUS_ATTACHMENT_TOO_LARGE");
      const download = await fetch(downloadUrl.href, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(25000) });
      if (!download.ok) throw bridgeError("MANUS_ATTACHMENT_DOWNLOAD_FAILED", download.status);
      const finalUrl = new URL(download.url || downloadUrl.href);
      if (finalUrl.protocol !== "https:") throw bridgeError("MANUS_ATTACHMENT_URL_INVALID");
      const contentLength = Number(download.headers.get("content-length") || declaredSize || 0);
      if (contentLength > 15 * 1024 * 1024) throw bridgeError("MANUS_ATTACHMENT_TOO_LARGE");
      const bytes = new Uint8Array(await download.arrayBuffer());
      downloadedByName.set(filename.toLowerCase(), bytes);
      if (!bytes.length) throw bridgeError("MANUS_ATTACHMENT_EMPTY");
      if (bytes.length > 15 * 1024 * 1024) throw bridgeError("MANUS_ATTACHMENT_TOO_LARGE");
      totalBytes += bytes.length;
      if (totalBytes > 40 * 1024 * 1024) throw bridgeError("MANUS_ATTACHMENTS_TOTAL_TOO_LARGE");

      const validation = await validateArtifact({
        fileName: filename,
        mimeType: download.headers.get("content-type") || item.mime_type || "application/octet-stream",
        bytes
      });
      // A deliberately-invalid earlier revision (for example v1/pending) is
      // still archived as audit evidence. Its failed validation must not stop
      // the corrected v2 artifact from being archived and checked independently.
      const expectedBlobSha = await gitBlobSha(bytes);
      const expectedSha256 = await sha256Hex(bytes);
      const path = "artifacts/manus/" + safeTaskId + "/" + expectedSha256.slice(0, 12) + "-" + String(index + 1).padStart(2, "0") + "-" + filename;
      const encodedPath = path.split("/").map(encodeURIComponent).join("/");
      const apiPath = "https://api.github.com/repos/" + REPOSITORY + "/contents/" + encodedPath;
      const branchQuery = branch ? "?ref=" + encodeURIComponent(String(branch)) : "";
      const response = await fetch(apiPath + branchQuery, {
        method: "PUT",
        headers: {
          accept: "application/vnd.github+json", authorization: "Bearer " + token.trim(),
          "content-type": "application/json", "user-agent": "SYNORA-Manus-Artifact-Relay",
          "x-github-api-version": "2022-11-28"
        },
        body: JSON.stringify({
          message: "Add Manus output " + filename + " for task " + safeTaskId,
          content: bytesToBase64(bytes),
          ...(branch ? { branch: String(branch) } : {})
        }),
        signal: AbortSignal.timeout(25000)
      });
      let data = await response.json().catch(() => ({}));
      if (response.status === 422) {
        const existing = await fetch(apiPath + branchQuery, {
          headers: {
            accept: "application/vnd.github+json", authorization: "Bearer " + token.trim(),
            "user-agent": "SYNORA-Manus-Artifact-Relay", "x-github-api-version": "2022-11-28"
          },
          signal: AbortSignal.timeout(15000)
        });
        const existingData = await existing.json().catch(() => ({}));
        if (existing.ok && typeof existingData?.html_url === "string") {
          data = { content: { html_url: existingData.html_url, sha: existingData.sha, size: existingData.size } };
        }
      }
      if ((!response.ok && typeof data?.content?.html_url !== "string")
        || data?.content?.sha !== expectedBlobSha || Number(data?.content?.size) !== bytes.length) {
        throw bridgeError(response.status === 401 || response.status === 403
          ? "GITHUB_ARTIFACT_PERMISSION_DENIED" : "GITHUB_ARTIFACT_INTEGRITY_CHECK_FAILED", response.status);
      }
      return {
        file_name: filename, sourceUrl: String(item.url || ""), path, size_bytes: bytes.length,
        url: data.content.html_url,
        raw_url: "https://raw.githubusercontent.com/" + REPOSITORY + "/" + (branch ? String(branch).split("/").map(encodeURIComponent).join("/") : "main") + "/" + path.split("/").map(encodeURIComponent).join("/"),
        verification: {
          ...validation, sha256: expectedSha256, githubBlobSha: data.content.sha,
          githubSizeBytes: Number(data.content.size), githubIntegrity: true
        }
      };
    } catch (error) {
      return {
        file_name: filename, sourceUrl: String(item.url || ""), path: null, size_bytes: 0,
        verification: {
          ok: false, githubIntegrity: false, sha256: null,
          error: String(error?.code || error?.message || "MANUS_ARTIFACT_ARCHIVE_FAILED").slice(0, 180),
          warnings: [String(error?.code || error?.message || "archive_failed").slice(0, 180)]
        }
      };
    }
  });

  // A .sha256 sidecar is meaningful only when its digest matches the paired
  // archive bytes. Validate the pair, not just the sidecar's text syntax.
  for (const item of saved.filter(file => /\.sha256$/i.test(String(file.file_name || "")))) {
    const targetName = String(item.file_name).replace(/\.sha256$/i, "").toLowerCase();
    const targetBytes = downloadedByName.get(targetName);
    const sidecarBytes = downloadedByName.get(String(item.file_name).toLowerCase());
    let expectedDigest = "";
    if (sidecarBytes) {
      try {
        expectedDigest = new TextDecoder("utf-8", { fatal: true }).decode(sidecarBytes).trim().split(/\s+/)[0] || "";
      } catch {}
    }
    const digestMatches = Boolean(targetBytes)
      && /^[a-f0-9]{64}$/i.test(expectedDigest)
      && await sha256Hex(targetBytes) === expectedDigest.toLowerCase();
    item.verification.checks = {
      ...(item.verification.checks || {}),
      sha256TargetPresent: Boolean(targetBytes),
      sha256Matches: digestMatches
    };
    item.verification.ok = item.verification.ok === true && digestMatches;
    if (!digestMatches) {
      item.verification.error = item.verification.error || "MANUS_SHA256_SIDECAR_MISMATCH";
      item.verification.warnings = [
        ...(Array.isArray(item.verification.warnings) ? item.verification.warnings : []),
        "فایل SHA-256 با آرشیو متناظر تطبیق داده نشد."
      ];
    }
  }
  return saved;
}

/**
 * Requests a ZIP bundle on the isolated Preview archive branch.
 * A marker commit triggers the dedicated GitHub Actions builder; no production branch is touched.
 */
export async function requestManusArchiveZip(env, taskId, branch, options = null) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    throw bridgeError("GITHUB_ARTIFACT_TOKEN_NOT_CONFIGURED");
  }
  const safeTaskId = String(taskId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(safeTaskId)) {
    throw bridgeError("INVALID_MANUS_TASK_ID");
  }
  const safeBranch = String(branch || "").trim();
  if (safeBranch !== "rebuild/telegram-hub-v1") {
    throw bridgeError("GITHUB_ARCHIVE_BRANCH_INVALID");
  }

  const path = "artifacts/manus/" + safeTaskId + "/ZIP_REQUESTED.json";
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const url = "https://api.github.com/repos/" + REPOSITORY + "/contents/" + encodedPath;
  const headers = {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token.trim(),
    "content-type": "application/json",
    "user-agent": "SYNORA-Manus-Artifact-Relay",
    "x-github-api-version": "2022-11-28"
  };

  const existing = await fetch(url + "?ref=" + encodeURIComponent(safeBranch), {
    headers,
    signal: AbortSignal.timeout(12000)
  });
  let existingSha = null;
  if (existing.ok) {
    const data = await existing.json().catch(() => ({}));
    existingSha = typeof data.sha === "string" ? data.sha : null;
    if (!existingSha) throw bridgeError("GITHUB_ARCHIVE_ZIP_MARKER_LOOKUP_FAILED", existing.status);
  } else if (existing.status !== 404) {
    throw bridgeError("GITHUB_ARCHIVE_ZIP_MARKER_LOOKUP_FAILED", existing.status);
  }

  const notification = options && typeof options === "object" ? options : {};
  const chatId = notification.chatId == null ? null : String(notification.chatId);
  const messageId = Number(notification.messageId);
  if ((chatId === null) !== (!Number.isSafeInteger(messageId) || messageId <= 0)) {
    throw bridgeError("INVALID_ARCHIVE_STATUS_MESSAGE");
  }
  const marker = JSON.stringify({
    taskId: safeTaskId,
    requestedAt: new Date().toISOString(),
    ...(chatId !== null ? { telegramChatId: chatId, telegramMessageId: messageId } : {})
  }, null, 2);
  const response = await fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      message: "Request Manus ZIP archive for task " + safeTaskId,
      content: btoa(marker),
      branch: safeBranch,
      ...(existingSha ? { sha: existingSha } : {})
    }),
    signal: AbortSignal.timeout(15000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || typeof result?.content?.path !== "string") {
    throw bridgeError(response.status === 401 || response.status === 403
      ? "GITHUB_ARCHIVE_ZIP_PERMISSION_DENIED"
      : "GITHUB_ARCHIVE_ZIP_REQUEST_FAILED", response.status);
  }
  return {
    taskId: safeTaskId,
    markerPath: path,
    commitSha: result.commit?.sha || null,
    requestedAt: JSON.parse(marker).requestedAt
  };
}

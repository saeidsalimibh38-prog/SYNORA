import { validateArtifact } from "../artifact-validation.js";

const REPOSITORY = "saeidsalimibh38-prog/SYNORA";
const BRANCH = "synora-workspace";
const API = "https://api.github.com/repos/" + REPOSITORY + "/contents/";

function fail(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

function safeSlug(value) {
  const slug = String(value || "").normalize("NFKD").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 52);
  return slug || "synora-project";
}

function safeName(value) {
  const name = String(value || "output.bin").normalize("NFKC")
    .replace(/[\/\\\\]/g, "-").replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 100);
  return name && name !== "." && name !== ".." ? name : "output.bin";
}

function encodePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function gitBlobSha(bytes) {
  const header = new TextEncoder().encode("blob " + bytes.length + "\0");
  const payload = new Uint8Array(header.length + bytes.length);
  payload.set(header);
  payload.set(bytes, header.length);
  const digest = await crypto.subtle.digest("SHA-1", payload);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function decodeBase64(value) {
  const binary = atob(String(value || "").replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function headers(token, json = false) {
  return {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + token,
    "user-agent": "SYNORA-Workspace-Writeback",
    "x-github-api-version": "2022-11-28",
    ...(json ? { "content-type": "application/json" } : {})
  };
}

export async function writeManusProjectArtifacts(env, {
  project, taskId, attachments, fetchImpl = fetch, now = new Date()
}) {
  const token = env?.GITHUB_ACTIONS_TOKEN;
  if (typeof token !== "string" || !token.trim()) throw fail("WORKSPACE_WRITE_NOT_CONFIGURED");
  const safeTaskId = String(taskId || "").trim();
  if (!/^[a-zA-Z0-9_-]{8,100}$/.test(safeTaskId)) throw fail("WORKSPACE_WRITE_TASK_ID_INVALID");
  const items = Array.isArray(attachments) ? attachments.slice(0, 10) : [];
  if (!items.length) return { written: false, reason: "NO_ATTACHMENTS" };

  if (project?.githubRepo && (project.githubRepo !== REPOSITORY || project.githubBranch !== BRANCH)) {
    throw fail("WORKSPACE_TARGET_MISMATCH");
  }
  const auth = token.trim();
  const request = async (path) => {
    const response = await fetchImpl(API + encodePath(path) + "?ref=" + encodeURIComponent(BRANCH), {
      headers: headers(auth), signal: AbortSignal.timeout(12000)
    });
    if (response.status === 404) return null;
    if (!response.ok) throw fail(response.status === 401 || response.status === 403
      ? "WORKSPACE_WRITE_PERMISSION_DENIED" : "WORKSPACE_READ_FAILED", response.status);
    return response.json();
  };
  const writeNew = async (path, bytes, message) => {
    const check = await request(path);
    const expectedSha = await gitBlobSha(bytes);
    if (check) {
      if (check.sha !== expectedSha || Number(check.size) !== bytes.length) {
        throw fail("WORKSPACE_FILE_ALREADY_EXISTS");
      }
      return { path, sha: check.sha, size_bytes: bytes.length, url: check.html_url || null, reused: true };
    }
    const response = await fetchImpl(API + encodePath(path), {
      method: "PUT", headers: headers(auth, true),
      body: JSON.stringify({
        message, content: toBase64(bytes), branch: BRANCH
      }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.content?.sha || Number(data.content.size) !== bytes.length) {
      throw fail(response.status === 401 || response.status === 403
        ? "WORKSPACE_WRITE_PERMISSION_DENIED" : "WORKSPACE_FILE_WRITE_FAILED", response.status);
    }
    return { path, sha: data.content.sha, size_bytes: bytes.length, url: data.content.html_url || null };
  };
  const writeTextNew = async (path, value, message) =>
    writeNew(path, new TextEncoder().encode(String(value)), message);

  const indexPath = "experiments/PROJECT_INDEX.md";
  const indexData = await request(indexPath);
  if (!indexData?.content || indexData.encoding !== "base64") throw fail("WORKSPACE_INDEX_UNAVAILABLE");
  const indexText = decodeBase64(indexData.content);
  const existingRows = [...indexText.matchAll(/^\|\s*([^|]+?)\s*\|\s*`experiments\/([a-z0-9-]+)\/`\s*\|/gmi)];
  const selectedSlug = /^[a-z0-9][a-z0-9-]{0,62}$/.test(String(project?.workspaceProjectId || ""))
    ? String(project.workspaceProjectId) : null;
  let slug = selectedSlug || safeSlug(project?.name || "synora-project");
  if (!selectedSlug && existingRows.some(match => match[2] === slug)) {
    slug = (slug.slice(0, 43) + "-" + safeTaskId.slice(-8).toLowerCase()).slice(0, 62);
  }
  const root = "experiments/" + slug;
  const manifestPath = root + "/SYNORA_PROJECT.json";
  const manifestResponse = await request(manifestPath);
  const isNew = !manifestResponse;
  if (isNew && selectedSlug) throw fail("WORKSPACE_PROJECT_NOT_FOUND");
  if (!isNew && !selectedSlug && existingRows.some(match => match[2] === slug)) {
    throw fail("WORKSPACE_PROJECT_SLUG_COLLISION");
  }
  let manifest;
  if (manifestResponse) {
    if (manifestResponse.encoding !== "base64") throw fail("WORKSPACE_MANIFEST_FORMAT_INVALID");
    try { manifest = JSON.parse(decodeBase64(manifestResponse.content)); }
    catch { throw fail("WORKSPACE_MANIFEST_INVALID"); }
    if (manifest.project_id !== slug || manifest.path !== root + "/") throw fail("WORKSPACE_MANIFEST_MISMATCH");
  } else {
    manifest = {
      schema_version: 1, project_id: slug,
      name: String(project?.name || "SYNORA project").slice(0, 120),
      status: "in_progress", summary: String(project?.description || "Project created through SYNORA and executed by Manus.").slice(0, 2000),
      repository: REPOSITORY, branch: BRANCH, path: root + "/",
      entry_points: [], test_record: { status: "not_recorded", command: null, result: "No test report was supplied in the completion event." },
      artifacts: [], latest_commit: null, updated_at: now.toISOString().slice(0, 10), notes: []
    };
  }

  const taskFolder = root + "/deliverables/" + safeTaskId;
  const written = [];
  let total = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i] || {};
    let url;
    try { url = new URL(String(item.url || "")); } catch { throw fail("WORKSPACE_ATTACHMENT_URL_INVALID"); }
    if (url.protocol !== "https:" || url.username || url.password) throw fail("WORKSPACE_ATTACHMENT_URL_INVALID");
    if (Number(item.size_bytes || 0) > 15 * 1024 * 1024) throw fail("WORKSPACE_ATTACHMENT_TOO_LARGE");
    const response = await fetchImpl(url.href, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw fail("WORKSPACE_ATTACHMENT_DOWNLOAD_FAILED", response.status);
    const finalUrl = new URL(response.url || url.href);
    if (finalUrl.protocol !== "https:") throw fail("WORKSPACE_ATTACHMENT_URL_INVALID");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw fail("WORKSPACE_ATTACHMENT_SIZE_INVALID");
    total += bytes.length;
    if (total > 40 * 1024 * 1024) throw fail("WORKSPACE_ATTACHMENTS_TOTAL_TOO_LARGE");
    const filename = safeName(item.file_name || item.filename);
    const validation = await validateArtifact({
      fileName: filename, mimeType: response.headers.get("content-type") || item.mime_type || "application/octet-stream", bytes
    });
    if (!validation.ok) throw fail("WORKSPACE_ATTACHMENT_VALIDATION_FAILED");
    const digest = String(validation.sha256 || await gitBlobSha(bytes)).slice(0, 64);
    const rawPath = "artifacts/manus/" + safeTaskId + "/" + digest.slice(0, 12) + "-" + String(i + 1).padStart(2, "0") + "-" + filename;
    const rawSaved = await writeNew(rawPath, bytes, "Archive raw Manus output " + filename + " for task " + safeTaskId);
    const path = taskFolder + "/" + String(i + 1).padStart(2, "0") + "-" + filename;
    const saved = await writeNew(path, bytes, "Archive Manus deliverable " + filename + " for task " + safeTaskId);
    written.push({ ...saved, rawPath: rawSaved.path, verified: true, sha256: digest });
  }

  const priorArtifacts = Array.isArray(manifest.artifacts) ? manifest.artifacts : [];
  const priorPaths = new Set(priorArtifacts.map(item => item?.path).filter(Boolean));
  manifest.artifacts = [...priorArtifacts,
    ...written.flatMap(item => [
      ...(priorPaths.has(item.rawPath) ? [] : [{ path: item.rawPath, verified: true, task_id: safeTaskId, sha256: item.sha256, kind: "raw_manus_output" }]),
      ...(priorPaths.has(item.path) ? [] : [{ path: item.path, verified: true, task_id: safeTaskId, sha256: item.sha256, kind: "project_deliverable" }])
    ])].slice(-100);
  manifest.updated_at = now.toISOString().slice(0, 10);
  manifest.status = "needs_verification";
  if (isNew) {
    await writeTextNew(root + "/README.md",
      "# " + manifest.name + "\n\nProject workspace created by SYNORA.\n\n## Deliverables\n\nTask outputs are stored in the `deliverables/` directory, grouped by Manus task ID.\n",
      "Initialize SYNORA project " + slug);
  }
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  if (manifestResponse) {
    const response = await fetchImpl(API + encodePath(manifestPath), {
      method: "PUT", headers: headers(auth, true),
      body: JSON.stringify({
        message: "Update project manifest for Manus task " + safeTaskId,
        content: toBase64(new TextEncoder().encode(manifestText)),
        sha: manifestResponse.sha, branch: BRANCH
      }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.content?.sha) throw fail("WORKSPACE_MANIFEST_UPDATE_FAILED", response.status);
  } else {
    await writeTextNew(manifestPath, manifestText, "Register SYNORA project " + slug);
  }

  const row = "| " + manifest.name.replace(/[|\r\n]/g, " ").slice(0, 120)
    + " | `" + root + "/` | `needs_verification` | Manus task " + safeTaskId + " deliverables archived. |";
  const updatedLines = indexText.split(/\r?\n/).map(line => {
    const match = line.match(/^\|\s*([^|]+?)\s*\|\s*`experiments\/([a-z0-9-]+)\/`\s*\|\s*`?(available|in_progress|blocked|needs_verification|completed)`?\s*\|\s*([^|]*)\|$/i);
    return match && match[2] === slug ? row : line;
  });
  if (!existingRows.some(match => match[2] === slug)) updatedLines.push(row);
  const updatedIndex = updatedLines.join("\n").replace(/\s*$/, "\n");
  const indexWrite = await fetchImpl(API + encodePath(indexPath), {
    method: "PUT", headers: headers(auth, true),
    body: JSON.stringify({
      message: "Update SYNORA project registry for " + slug,
      content: toBase64(new TextEncoder().encode(updatedIndex)),
      sha: indexData.sha, branch: BRANCH
    }),
    signal: AbortSignal.timeout(20000)
  });
  if (!indexWrite.ok) throw fail("WORKSPACE_INDEX_UPDATE_FAILED", indexWrite.status);
  return {
    written: true, repository: REPOSITORY, branch: BRANCH, project_id: slug,
    project_path: root + "/", task_path: taskFolder + "/", files: written
  };
}

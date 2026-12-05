import { createHash } from "node:crypto";

export const STATUS_STATES = new Set([
  "received",
  "accepted",
  "planning",
  "running",
  "checkpoint",
  "paused",
  "error",
  "completed"
]);

const MAX_SUMMARY = 500;
const MAX_PHASE = 160;
const MAX_TEXT = 240;
const MARKER_RE = /<!--\s*SYNORA_STATUS\s+([\s\S]*?)\s*-->/;

function text(value, max = MAX_TEXT) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function stringList(value, maxItems = 20) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, maxItems);
}

export function parseStatusComment(body) {
  if (typeof body !== "string") return { ok: false, error: "comment body is not text" };
  const match = body.match(MARKER_RE);
  if (!match) return { ok: false, error: "status marker is missing" };
  let value;
  try {
    value = JSON.parse(match[1]);
  } catch {
    return { ok: false, error: "status marker is not valid JSON" };
  }
  const event = {
    schema: value?.schema,
    event_id: text(value?.event_id, 120),
    project_id: text(value?.project_id, 120),
    status: text(value?.status, 40),
    phase: text(value?.phase, MAX_PHASE),
    summary: text(value?.summary, MAX_SUMMARY),
    files: stringList(value?.files),
    commits: stringList(value?.commits),
    remaining: text(value?.remaining, MAX_TEXT),
    next_step: text(value?.next_step, MAX_TEXT),
    checkpoint: text(value?.checkpoint, MAX_TEXT),
    resume_point: text(value?.resume_point, MAX_TEXT),
    error: text(value?.error, MAX_TEXT),
    observed_at: text(value?.observed_at, 80)
  };
  const errors = [];
  if (event.schema !== "synora-status/v1") errors.push("schema must be synora-status/v1");
  if (!event.event_id) errors.push("event_id is required");
  if (!event.project_id) errors.push("project_id is required");
  if (!STATUS_STATES.has(event.status)) errors.push("status is unsupported");
  if (!event.summary) errors.push("summary is required");
  if ((event.status === "checkpoint" || event.status === "paused") && !event.checkpoint && !event.resume_point) {
    errors.push("checkpoint or resume_point is required for checkpoint/paused status");
  }
  if (event.status === "error" && !event.error) errors.push("error is required for error status");
  if (errors.length) return { ok: false, error: errors.join("; "), event };
  return { ok: true, event };
}

export function isAllowedActor(actor, configuredActors = "") {
  const normalized = String(actor || "").trim();
  if (!normalized) return false;
  const configured = String(configuredActors || "").split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  return normalized === "github-actions[bot]" || configured.includes(normalized);
}

export function isAuthorizedComment({ issueAuthor, repositoryOwner, commentAuthor, body, configuredActors = "" }) {
  if (!issueAuthor || !repositoryOwner || issueAuthor !== repositoryOwner) return false;
  const hasStatusMarker = typeof body === "string" && /<!--\s*SYNORA_STATUS\b/.test(body);
  const structured = parseStatusComment(body);
  if (hasStatusMarker) {
    return structured.ok && (commentAuthor === repositoryOwner || isAllowedActor(commentAuthor, configuredActors));
  }
  return commentAuthor === repositoryOwner || isAllowedActor(commentAuthor, configuredActors);
}

export function dedupeKey({ repository, issueNumber, event }) {
  const identity = `${repository || "unknown"}:${issueNumber || "unknown"}:${event.project_id}:${event.event_id}`;
  return createHash("sha256").update(identity).digest("hex");
}

export function formatTelegramStatus(event, issueNumber) {
  const labels = {
    received: "ثبت درخواست در پل",
    accepted: "پذیرش درخواست توسط Worker Preview",
    planning: "بررسی و برنامه‌ریزی",
    running: "در حال اجرا",
    checkpoint: "ذخیره پیشرفت",
    paused: "توقف موقت",
    error: "خطا/مسدودشدن",
    completed: "تکمیل"
  };
  const lines = [`SYNORA #${issueNumber} — ${labels[event.status] || event.status}`, event.summary];
  if (event.phase) lines.push(`مرحله: ${event.phase}`);
  if (event.files.length) lines.push(`فایل‌ها: ${event.files.join(", ")}`);
  if (event.commits.length) lines.push(`Commitها: ${event.commits.join(", ")}`);
  if (event.checkpoint) lines.push(`Checkpoint: ${event.checkpoint}`);
  if (event.resume_point) lines.push(`ادامه از: ${event.resume_point}`);
  if (event.remaining) lines.push(`باقی‌مانده: ${event.remaining}`);
  if (event.next_step) lines.push(`قدم بعدی: ${event.next_step}`);
  if (event.error) lines.push(`جزئیات خطا: ${event.error}`);
  return lines.join("\n").slice(0, 3900);
}

export function makeStatusComment(event) {
  const parsed = parseStatusComment(`<!-- SYNORA_STATUS ${JSON.stringify(event)} -->`);
  if (!parsed.ok) throw new Error(parsed.error);
  return [
    `<!-- SYNORA_STATUS_EVENT:${event.event_id} -->`,
    `<!-- SYNORA_STATUS ${JSON.stringify(event)} -->`,
    "",
    `**وضعیت Preview:** ${event.summary}`
  ].join("\n");
}

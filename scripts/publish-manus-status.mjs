import { makeStatusComment, parseStatusComment } from "../src/manus-status.js";

const [, , rawEvent] = process.argv;
if (!rawEvent) {
  console.error("Usage: node scripts/publish-manus-status.mjs '<json-event>'");
  process.exit(2);
}

let event;
try {
  event = JSON.parse(rawEvent);
} catch {
  console.error("Status event is not valid JSON.");
  process.exit(2);
}
const parsed = parseStatusComment(`<!-- SYNORA_STATUS ${JSON.stringify(event)} -->`);
if (!parsed.ok) {
  console.error(`Invalid status event: ${parsed.error}`);
  process.exit(2);
}

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const repository = process.env.GITHUB_REPOSITORY;
const issueNumber = process.env.ISSUE_NUMBER;
if (!token || !repository || !issueNumber) {
  console.error("GH_TOKEN, GITHUB_REPOSITORY and ISSUE_NUMBER are required.");
  process.exit(2);
}

const api = `https://api.github.com/repos/${repository}/issues/${issueNumber}/comments`;
const headers = {
  accept: "application/vnd.github+json",
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
  "user-agent": "SYNORA-issue-105-preview-status",
  "x-github-api-version": "2022-11-28"
};
const existingResponse = await fetch(`${api}?per_page=100`, { headers });
if (!existingResponse.ok) throw new Error(`Could not read issue comments (HTTP ${existingResponse.status}).`);
const existing = await existingResponse.json();
const marker = `<!-- SYNORA_STATUS_EVENT:${event.event_id} -->`;
if (existing.some((comment) => typeof comment.body === "string" && comment.body.includes(marker))) {
  console.log(`Status event ${event.event_id} already exists; deduplicated.`);
  process.exit(0);
}

const response = await fetch(api, { method: "POST", headers, body: JSON.stringify({ body: makeStatusComment(event) }) });
if (!response.ok) throw new Error(`Could not publish status comment (HTTP ${response.status}).`);
console.log(`Published status event ${event.event_id}.`);

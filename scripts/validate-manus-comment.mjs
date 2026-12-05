import { appendFile } from "node:fs/promises";
import { isAuthorizedComment, parseStatusComment } from "../src/manus-status.js";

const output = process.env.GITHUB_OUTPUT;
const body = process.env.COMMENT_BODY || "";
const structuredMarker = /<!--\s*SYNORA_STATUS\b/.test(body);
const parsed = structuredMarker ? parseStatusComment(body) : { ok: false };
const authorized = structuredMarker
  ? parsed.ok && isAuthorizedComment({
      issueAuthor: process.env.ISSUE_AUTHOR,
      repositoryOwner: process.env.REPOSITORY_OWNER,
      commentAuthor: process.env.COMMENT_AUTHOR,
      body,
      configuredActors: process.env.SYNORA_MANUS_ALLOWED_ACTORS
    })
  : isAuthorizedComment({
      issueAuthor: process.env.ISSUE_AUTHOR,
      repositoryOwner: process.env.REPOSITORY_OWNER,
      commentAuthor: process.env.COMMENT_AUTHOR,
      body,
      configuredActors: process.env.SYNORA_MANUS_ALLOWED_ACTORS
    });

if (output) {
  await appendFile(output, `authorized=${authorized ? "true" : "false"}\nstructured=${structuredMarker ? "true" : "false"}\n`);
}
if (!authorized) {
  if (structuredMarker && !parsed.ok) console.log(`Rejected incomplete or invalid structured status: ${parsed.error}`);
  else console.log(`Rejected comment author ${process.env.COMMENT_AUTHOR || "unknown"}; no Telegram delivery.`);
} else {
  console.log("Comment authorization passed; Telegram delivery may proceed.");
}

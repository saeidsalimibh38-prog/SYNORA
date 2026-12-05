import { formatTelegramStatus, parseStatusComment } from "../src/manus-status.js";

const body = process.env.COMMENT_BODY || "";
const parsed = parseStatusComment(body);
if (parsed.ok) {
  process.stdout.write(formatTelegramStatus(parsed.event, process.env.ISSUE_NUMBER || "unknown"));
} else {
  const text = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim()
    .slice(0, 3500);
  process.stdout.write(text);
}

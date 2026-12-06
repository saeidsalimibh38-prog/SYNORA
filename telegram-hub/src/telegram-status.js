export function classifyTelegramEditFailure(result) {
  const description = String(result?.description || result?.error?.message || "");
  if (/message is not modified/i.test(description)) return "unchanged";
  if (/message to edit not found/i.test(description)) return "not_found";
  return "failed";
}

/**
 * Selects only the newest version of each versioned self-correction artifact
 * for final quality gating and delivery. Earlier versions remain archived.
 */
export function selectFinalManusAttachments(attachments) {
  const items = Array.isArray(attachments) ? attachments : [];
  const selfCorrectionSet = items.some(item => /self.?correction/i.test(String(item?.file_name || item?.filename || "")));
  if (!selfCorrectionSet) return items;
  const latestByStem = new Map();
  for (const item of items) {
    const name = String(item?.file_name || item?.filename || "");
    const match = name.match(/^(.*?)-v(\d+)(\.[^.]+)$/i);
    if (!match) continue;
    const key = (match[1] + match[3]).toLowerCase();
    const version = Number(match[2]);
    if (!latestByStem.has(key) || version > latestByStem.get(key)) latestByStem.set(key, version);
  }
  return items.filter(item => {
    const name = String(item?.file_name || item?.filename || "");
    // Audit reports are auxiliary evidence: archive them, but do not let an
    // optional report file block acceptance or delivery of the requested ZIP.
    if (/audit[-_ ]?report/i.test(name)) return false;
    const match = name.match(/^(.*?)-v(\d+)(\.[^.]+)$/i);
    if (!match) return true;
    const key = (match[1] + match[3]).toLowerCase();
    return Number(match[2]) === latestByStem.get(key);
  });
}

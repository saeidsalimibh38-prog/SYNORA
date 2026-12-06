/**
 * Selects only the newest version of each versioned self-correction artifact
 * for final quality gating and delivery. Earlier versions remain archived.
 */
export function selectFinalManusAttachments(attachments) {
  const items = Array.isArray(attachments) ? attachments : [];
  if (!items.some(item => /self.?correction/i.test(String(item?.file_name || item?.filename || "")))) return items;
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
    const match = name.match(/^(.*?)-v(\d+)(\.[^.]+)$/i);
    if (!match) return true;
    const key = (match[1] + match[3]).toLowerCase();
    return Number(match[2]) === latestByStem.get(key);
  });
}

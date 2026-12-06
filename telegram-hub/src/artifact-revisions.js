/**
 * Selects only user-facing final artifacts for quality gating and delivery.
 * All source attachments are still archived separately as audit evidence.
 */
export function selectFinalManusAttachments(attachments) {
  const items = Array.isArray(attachments) ? attachments : [];
  const named = items.map(item => ({
    item,
    name: String(item?.file_name || item?.filename || "")
  }));

  // Self-correction proof runs request one ZIP as the deliverable. JSON reports,
  // receipts and MIME evidence remain archived, but are not user deliverables.
  const primaryArchives = named.filter(({name}) =>
    /\.zip$/i.test(name) && /self.?correction|proof/i.test(name)
  );
  if (primaryArchives.length) {
    const versioned = primaryArchives.filter(({name}) => /-v\d+\.zip$/i.test(name));
    if (versioned.length) {
      const highest = Math.max(...versioned.map(({name}) => Number(name.match(/-v(\d+)\.zip$/i)?.[1] || 0)));
      return versioned
        .filter(({name}) => Number(name.match(/-v(\d+)\.zip$/i)?.[1] || 0) === highest)
        .map(({item}) => item);
    }
    return primaryArchives.map(({item}) => item);
  }

  // Generic project artifacts: if no versioned siblings exist, preserve the
  // original attachment set. Otherwise select the newest version per stem.
  const hasVersionedSibling = named.some(({name}) => /^(.*?)-v\\d+(\\.[^.]+)$/i.test(name));
  if (!hasVersionedSibling) return items;
  const latestByStem = new Map();
  for (const {name} of named) {
    const match = name.match(/^(.*?)-v(\d+)(\.[^.]+)$/i);
    if (!match) continue;
    const key = (match[1] + match[3]).toLowerCase();
    const version = Number(match[2]);
    if (!latestByStem.has(key) || version > latestByStem.get(key)) latestByStem.set(key, version);
  }
  return named.filter(({name}) => {
    if (/\.(?:json|log)$/i.test(name) || /audit[-_ ]?report|execution[-_ ]?report|validation|receipt|mime[-_ ]?evidence/i.test(name)) return false;
    const match = name.match(/^(.*?)-v(\d+)(\.[^.]+)$/i);
    if (!match) {
      // If a versioned sibling exists, the unversioned file is its stale base
      // revision and must not enter final review or delivery.
      const stemKey = name.toLowerCase();
      if (latestByStem.has(stemKey)) return false;
      return /\.(?:zip|pdf|docx|xlsx|pptx|png|jpe?g)$/i.test(name);
    }
    const key = (match[1] + match[3]).toLowerCase();
    return Number(match[2]) === latestByStem.get(key);
  }).map(({item}) => item);
}

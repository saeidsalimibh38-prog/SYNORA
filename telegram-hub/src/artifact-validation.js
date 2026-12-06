const EXTENSIONS = Object.freeze({
  png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp",
  pdf: "pdf", zip: "zip", docx: "zip", xlsx: "zip", pptx: "zip", apk: "zip",
  mp4: "mp4", m4v: "mp4", mov: "mp4", mp3: "mp3", wav: "wav", ogg: "ogg",
  txt: "text", md: "text", csv: "text", json: "text", xml: "text",
  html: "text", css: "text", js: "text", ts: "text", log: "text"
});

function extensionOf(name) {
  const match = String(name || "").toLowerCase().match(/\\.([a-z0-9]{1,12})$/);
  return match ? match[1] : "";
}

function starts(bytes, signature, offset = 0) {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes, start, end) {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function inspectZipCentralDirectory(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) return null;
  const u16 = offset => bytes[offset] | (bytes[offset + 1] << 8);
  const u32 = offset => (bytes[offset] | (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  const first = Math.max(0, bytes.length - 22 - 65535);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= first; offset--) {
    if (u32(offset) === 0x06054b50 && offset + 22 + u16(offset + 20) === bytes.length) {
      end = offset;
      break;
    }
  }
  if (end < 0 || u16(end + 4) !== 0 || u16(end + 6) !== 0 ||
      u16(end + 8) !== u16(end + 10) || u16(end + 10) === 0xffff) return null;
  const entries = u16(end + 10);
  const directorySize = u32(end + 12);
  const directoryOffset = u32(end + 16);
  if (entries > 10000 || directoryOffset + directorySize !== end ||
      directoryOffset > end || directorySize > end) return null;
  const names = [];
  let cursor = directoryOffset;
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) return null;
    const nameLength = u16(cursor + 28);
    const extraLength = u16(cursor + 30);
    const commentLength = u16(cursor + 32);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > end) return null;
    names.push(new TextDecoder("utf-8", { fatal: false }).decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength)
    ));
    cursor = next;
  }
  return cursor === directoryOffset + directorySize ? names : null;
}

function detectType(bytes) {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (ascii(bytes, 0, 5) === "%PDF-") return "pdf";
  if (inspectZipCentralDirectory(bytes) !== null) return "zip";
  const zipLocalLimit = Math.min(bytes.length - 4, 4096);
  for (let offset = 0; offset <= zipLocalLimit; offset++) {
    if (starts(bytes, [0x50, 0x4b, 0x03, 0x04], offset) ||
        starts(bytes, [0x50, 0x4b, 0x07, 0x08], offset)) return "zip";
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp") return "mp4";
  if (ascii(bytes, 0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "mp3";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WAVE") return "wav";
  if (ascii(bytes, 0, 4) === "OggS") return "ogg";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "text";
  } catch {
    return "unknown";
  }
}

function expectedMatches(expected, detected) {
  if (!expected || expected === "bin") return true;
  if (expected === "json") return detected === "text";
  return expected === detected;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Validates downloaded artifact bytes before they are archived or delivered.
 * Unknown extensions receive transport-level validation instead of a false
 * claim that their internal format was fully inspected.
 */
export async function validateArtifact({ fileName, mimeType = "", bytes } = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const name = String(fileName || "output.bin").slice(0, 160);
  const mime = String(mimeType || "application/octet-stream").split(";")[0].toLowerCase();
  const ext = extensionOf(name);
  const expected = EXTENSIONS[ext] || "";
  const detected = data.length ? detectType(data) : "empty";
  const zipEntries = expected === "zip" && detected === "zip" ? inspectZipCentralDirectory(data) : null;
  const checks = {
    nonEmpty: data.length > 0,
    sizeLimit: data.length > 0 && data.length <= 15 * 1024 * 1024,
    signature: !expected || expectedMatches(expected, detected),
    archiveStructure: expected !== "zip" || zipEntries !== null,
    apkManifest: ext !== "apk" || Boolean(zipEntries?.includes("AndroidManifest.xml")),
    utf8OrKnownBinary: detected !== "unknown" || !expected
  };
  if (expected === "json" && detected === "text") {
    try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)); }
    catch { checks.signature = false; }
  }
  const ok = Object.values(checks).every(Boolean);
  const warnings = [];
  if (!expected) warnings.push("ساختار داخلی این پسوند به‌صورت تخصصی بررسی نشد؛ اندازه و دریافت فایل کنترل شد.");
  if (mime !== "application/octet-stream" && detected !== "unknown" && expected &&
      !mime.includes(detected === "jpeg" ? "jpeg" : detected)) {
    warnings.push("نوع MIME اعلام‌شده با امضای فایل کاملاً هم‌خوان نیست.");
  }
  return {
    ok,
    fileName: name,
    sizeBytes: data.length,
    mimeType: mime,
    detectedType: detected,
    verificationLevel: expected ? "format_and_transport" : "transport_only",
    sha256: data.length ? await sha256(data) : null,
    checks,
    warnings,
    error: !checks.nonEmpty ? "artifact_empty"
      : !checks.sizeLimit ? "artifact_size_invalid"
        : !checks.signature ? "artifact_signature_mismatch"
          : !checks.archiveStructure ? "artifact_archive_invalid"
            : !checks.apkManifest ? "artifact_apk_manifest_missing"
              : !checks.utf8OrKnownBinary ? "artifact_format_unrecognized"
                : null
  };
}

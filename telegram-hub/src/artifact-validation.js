const EXTENSIONS = Object.freeze({
  png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp",
  pdf: "pdf", zip: "zip", docx: "zip", xlsx: "zip", pptx: "zip", apk: "zip",
  mp4: "mp4", m4v: "mp4", mov: "mp4", mp3: "mp3", wav: "wav", ogg: "ogg",
  txt: "text", md: "text", csv: "text", json: "json", xml: "text",
  html: "text", css: "text", js: "text", ts: "text", log: "text", sha256: "text"
});

function extensionOf(name) {
  const match = String(name || "").toLowerCase().match(/\.([a-z0-9]{1,12})$/);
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

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readZipEntries(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = offset => view.getUint16(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  const first = Math.max(0, bytes.length - 22 - 65535);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= first; offset--) {
    if (u32(offset) === 0x06054b50 && offset + 22 + u16(offset + 20) === bytes.length) { end = offset; break; }
  }
  if (end < 0 || u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== u16(end + 10)) return null;
  const count = u16(end + 10), size = u32(end + 12), offset = u32(end + 16);
  if (count > 10000 || offset + size !== end) return null;
  const entries = [];
  let cursor = offset;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) return null;
    const flags = u16(cursor + 8), method = u16(cursor + 10), checksum = u32(cursor + 16);
    const compressedSize = u32(cursor + 20), uncompressedSize = u32(cursor + 24);
    const nameLength = u16(cursor + 28), extraLength = u16(cursor + 30), commentLength = u16(cursor + 32);
    const localOffset = u32(cursor + 42), next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > end || localOffset + 30 > bytes.length || u32(localOffset) !== 0x04034b50) return null;
    const localNameLength = u16(localOffset + 26), localExtraLength = u16(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > bytes.length) return null;
    const name = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    entries.push({ name, flags, method, checksum, compressedSize, uncompressedSize, data: bytes.subarray(dataStart, dataStart + compressedSize) });
    cursor = next;
  }
  return cursor === offset + size ? entries : null;
}

async function unpackZipEntry(entry) {
  if (entry.flags & 1) throw new Error("encrypted_zip_entry");
  let data;
  if (entry.method === 0) data = entry.data;
  else if (entry.method === 8 && typeof DecompressionStream !== "undefined") {
    const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    data = new Uint8Array(await new Response(stream).arrayBuffer());
  } else throw new Error("unsupported_zip_compression");
  if (data.length !== entry.uncompressedSize || crc32(data) !== entry.checksum) throw new Error("zip_entry_integrity_failed");
  return data;
}

function validateTestJson(value, { requireCompleted = false } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["ریشه test.json باید یک شیء JSON باشد."];
  const issues = [];
  const testName = String(value.test || "").toLowerCase().replace(/[\\s_]+/g, "-");
  const requiredKeys = ["project", "test", "status"];
  if (requireCompleted || testName.includes("self-correction")) requiredKeys.push("version");
  for (const key of requiredKeys) {
    if (!(key in value)) {
      issues.push("فیلد الزامی " + key + " در test.json وجود ندارد.");
    } else if (typeof value[key] !== "string" || !value[key].trim()) {
      issues.push("فیلد " + key + " در test.json باید یک رشته غیرخالی باشد.");
    }
  }
  if ((requireCompleted || testName.includes("self-correction")) && value.status !== "completed") {
    issues.push("برای آزمون Self-Correction مقدار status باید دقیقاً completed باشد.");
  }
  return issues;
}

async function inspectSemanticJson(fileName, bytes, options = {}) {
  const issues = [];
  const name = String(fileName || "").split(String.fromCharCode(92)).join("/").split("/").pop().toLowerCase();
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (name === "test.json") issues.push(...validateTestJson(value, options));
  } catch {
    issues.push("JSON از نظر نحوی معتبر نیست.");
  }
  return issues;
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}


const REVIEWABLE_TEXT_EXTENSIONS = new Set(["txt","md","markdown","csv","json","xml","html","css","js","mjs","cjs","ts","tsx","jsx","log","sha256","py","java","kt","go","rs","yaml","yml","toml","ini","sh","sql","gradle","properties","swift","dart","vue","svelte","php","rb","cs","c","h","cpp","hpp"]);
function redactReviewContent(value) {
  return String(value || "")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{12,}\b/g, "[REDACTED TOKEN]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[REDACTED KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)\b(\s*[:=]\s*)(["']?)[^"'\\s,;]+\\3/gi, "$1$2[REDACTED]")
    .slice(0, 14000);
}
function xmlText(value) {
  return String(value || "").replace(/<w:tab\s*\/>/g, " ").replace(/<w:br\s*\/>/g, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, " ").trim();
}
async function extractArtifactReviewContent(fileName, bytes) {
  const name = String(fileName || "").replace(/\\/g, "/").split("/").pop();
  const ext = extensionOf(name);
  if (["apk","pdf","png","jpg","jpeg","gif","webp","mp4","m4v","mov","mp3","wav","ogg"].includes(ext))
    return { reviewable: false, preview: "", reason: "binary_format_not_extracted" };
  if (REVIEWABLE_TEXT_EXTENSIONS.has(ext)) {
    try {
      const preview = redactReviewContent(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      return preview.trim() ? { reviewable: true, preview, reason: null } : { reviewable: false, preview: "", reason: "empty_text" };
    } catch { return { reviewable: false, preview: "", reason: "text_decode_failed" }; }
  }
  if (ext !== "zip" && !["docx","pptx","xlsx"].includes(ext))
    return { reviewable: false, preview: "", reason: "unsupported_format" };
  const entries = readZipEntries(bytes);
  if (!entries) return { reviewable: false, preview: "", reason: "archive_contents_unavailable" };
  const selected = entries.filter(entry => {
    const path = entry.name.replace(/\\/g, "/"), lower = path.toLowerCase(), base = lower.split("/").pop();
    if (path.startsWith("/") || path.split("/").some(part => part === "..")) return false;
    if (/(^|\/)(?:\.env|secrets?|credentials?|private|node_modules|vendor|dist|build|\.git)(\/|$)/i.test(path)) return false;
    if (/\.(?:pem|key|p12|pfx|keystore|jks|db|sqlite|png|jpe?g|gif|webp|mp4|mp3|pdf|apk)$/i.test(path)) return false;
    if (ext === "docx") return lower === "word/document.xml" || lower === "word/footnotes.xml" || lower === "word/endnotes.xml";
    if (ext === "pptx") return /^ppt\/slides\/slide\d+\.xml$/.test(lower);
    if (ext === "xlsx") return lower === "xl/sharedstrings.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(lower);
    return REVIEWABLE_TEXT_EXTENSIONS.has(extensionOf(base));
  }).slice(0, 8);
  const chunks = []; let remaining = 12000;
  for (const entry of selected) {
    if (remaining <= 0 || entry.uncompressedSize > 200000) continue;
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(await unpackZipEntry(entry));
      const body = ["docx","pptx","xlsx"].includes(ext) ? xmlText(decoded) : decoded;
      const safe = redactReviewContent(body).slice(0, Math.min(3500, remaining));
      if (safe.trim()) { chunks.push("### " + entry.name + "\n" + safe); remaining -= safe.length; }
    } catch {}
  }
  const preview = chunks.join("\n\n").slice(0, 12000);
  return preview.trim() ? { reviewable: true, preview, reason: null } : { reviewable: false, preview: "", reason: "no_readable_entries" };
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
  let semanticIssues = [];
  if (expected === "json" && detected === "text") {
    semanticIssues = await inspectSemanticJson(name, data);
    if (semanticIssues.some(item => item.includes("JSON از نظر نحوی"))) checks.signature = false;
  }
  if (ext === "sha256" && detected === "text") {
    const checksumText = new TextDecoder("utf-8", { fatal: true }).decode(data).trim();
    const lines = checksumText.split(/\r?\n/).filter(Boolean);
    if (lines.length !== 1 || !/^[a-f0-9]{64}(?:[ \t]+\*?[^\r\n]+)?$/i.test(lines[0] || "")) {
      semanticIssues.push("فایل SHA-256 باید یک هش ۶۴ رقمی معتبر و در صورت نیاز نام فایل داشته باشد.");
    }
  }
  if (expected === "zip" && zipEntries !== null) {
    const parsedEntries = readZipEntries(data);
    if (!parsedEntries) {
      semanticIssues = ["فراداده فایل‌های داخل ZIP قابل بررسی نیست."];
    } else {
      const testArchive = /(?:^|[^a-z0-9])test(?:[^a-z0-9]|$)|self.?correction/i.test(name);
      const selfCorrectionArchive = /self.?correction/i.test(name);
      const rootTestEntries = parsedEntries.filter(entry =>
        entry.name.split(String.fromCharCode(92)).join("/").toLowerCase() === "test.json"
      );
      const semanticEntry = testArchive
        ? rootTestEntries[0]
        : parsedEntries.find(entry => entry.name.split(String.fromCharCode(92)).join("/").split("/").pop().toLowerCase() === "test.json");
      if (testArchive && rootTestEntries.length !== 1) {
        semanticIssues = ["بسته آزمون باید دقیقاً یک فایل test.json در ریشه ZIP داشته باشد."];
      } else if (semanticEntry) {
        try {
          semanticIssues = await inspectSemanticJson(
            semanticEntry.name,
            await unpackZipEntry(semanticEntry),
            { requireCompleted: selfCorrectionArchive }
          );
        } catch {
          semanticIssues = ["محتوای test.json داخل ZIP قابل استخراج یا اعتبارسنجی نیست."];
        }
      }
    }
  }
  checks.semanticJson = semanticIssues.length === 0;
  const contentReview = await extractArtifactReviewContent(name, data);
  const ok = Object.values(checks).every(Boolean);
  const warnings = [];
  if (!expected) warnings.push("ساختار داخلی این پسوند به‌صورت تخصصی بررسی نشد؛ اندازه و دریافت فایل کنترل شد.");
  warnings.push(...semanticIssues);
  const compatibleMime = {
    text: ["text/", "application/json", "application/xml", "application/javascript", "application/x-javascript"],
    json: ["application/json", "text/json"],
    zip: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
    jpeg: ["image/jpeg", "image/jpg"],
    png: ["image/png"],
    gif: ["image/gif"],
    webp: ["image/webp"],
    pdf: ["application/pdf"],
    mp4: ["video/mp4", "application/mp4"],
    mp3: ["audio/mpeg", "audio/mp3"],
    wav: ["audio/wav", "audio/x-wav"],
    ogg: ["audio/ogg", "application/ogg"]
  };
  const mimeMatches = !expected || mime === "application/octet-stream" || detected === "unknown"
    || (compatibleMime[detected] || []).some(prefix => prefix.endsWith("/") ? mime.startsWith(prefix) : mime === prefix)
    || mime.includes(detected === "jpeg" ? "jpeg" : detected);
  if (!mimeMatches) warnings.push("نوع MIME اعلام‌شده با امضای فایل کاملاً هم‌خوان نیست.");
  return {
    ok,
    fileName: name,
    sizeBytes: data.length,
    mimeType: mime,
    detectedType: detected,
    verificationLevel: expected ? "format_and_transport" : "transport_only",
    contentReviewable: contentReview.reviewable,
    contentPreview: contentReview.preview,
    contentReviewReason: contentReview.reason,
    sha256: data.length ? await sha256(data) : null,
    checks,
    warnings,
    error: !checks.nonEmpty ? "artifact_empty"
      : !checks.sizeLimit ? "artifact_size_invalid"
        : !checks.signature ? "artifact_signature_mismatch"
          : !checks.archiveStructure ? "artifact_archive_invalid"
            : !checks.apkManifest ? "artifact_apk_manifest_missing"
              : !checks.utf8OrKnownBinary ? "artifact_format_unrecognized"
                : !checks.semanticJson ? "artifact_json_schema_invalid"
                  : null
  };
}

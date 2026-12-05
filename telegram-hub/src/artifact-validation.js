const EXTENSIONS = Object.freeze({
  png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp",
  pdf: "pdf", zip: "zip", docx: "zip", xlsx: "zip", pptx: "zip", apk: "zip",
  mp4: "mp4", m4v: "mp4", mov: "mp4", mp3: "mp3", wav: "wav", ogg: "ogg",
  txt: "text", md: "text", csv: "text", json: "json", xml: "text",
  html: "text", css: "text", js: "text", ts: "text", log: "text"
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

function detectType(bytes) {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "webp";
  if (ascii(bytes, 0, 5) === "%PDF-") return "pdf";
  // ZIP may be a self-extracting archive or contain a short prepended stub.
  // Recognize the local-file header near the start, or the central-directory /
  // end-of-central-directory records near the end (including empty ZIP files).
  const zipLocalLimit = Math.min(bytes.length - 4, 4096);
  for (let offset = 0; offset <= zipLocalLimit; offset++) {
    if (starts(bytes, [0x50, 0x4b, 0x03, 0x04], offset)
      || starts(bytes, [0x50, 0x4b, 0x07, 0x08], offset)) return "zip";
  }
  const zipTailStart = Math.max(0, bytes.length - 65557);
  for (let offset = zipTailStart; offset <= bytes.length - 4; offset++) {
    if (starts(bytes, [0x50, 0x4b, 0x01, 0x02], offset)
      || starts(bytes, [0x50, 0x4b, 0x05, 0x06], offset)) return "zip";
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
  const checks = {
    nonEmpty: data.length > 0,
    sizeLimit: data.length > 0 && data.length <= 15 * 1024 * 1024,
    signature: !expected || expectedMatches(expected, detected),
    utf8OrKnownBinary: detected !== "unknown" || !expected
  };
  if (expected === "json" && detected === "text") {
    try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)); }
    catch { checks.signature = false; }
  }
  const ok = Object.values(checks).every(Boolean);
  const warnings = [];
  if (!expected) warnings.push("ساختار داخلی این پسوند به‌صورت تخصصی بررسی نشد؛ اندازه و دریافت فایل کنترل شد.");
  if (mime !== "application/octet-stream" && detected !== "unknown" && expected && !mime.includes(detected === "jpeg" ? "jpeg" : detected)) {
    // MIME headers are advisory; the file signature and extension are authoritative.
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
          : !checks.utf8OrKnownBinary ? "artifact_format_unrecognized"
            : null
  };
}

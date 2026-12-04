import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyManusGenericAttachment,
  safeManusFilename,
  inspectZipCentralDirectory,
  hasZipSignature,
  contentDispositionAttachment
} from "../src/worker.js";

function makeZip(entryName, content = "ok") {
  const name = Buffer.from(entryName, "utf8");
  const data = Buffer.from(content, "utf8");
  const local = Buffer.alloc(30 + name.length + data.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  data.copy(local, 30 + name.length);

  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  name.copy(central, 46);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length, 16);
  return new Uint8Array(Buffer.concat([local, central, end]));
}

test("classifies supported Manus generic attachments", () => {
  assert.equal(classifyManusGenericAttachment({ filename: "build.log" }).kind, "text");
  assert.equal(classifyManusGenericAttachment({ filename: "report.txt", content_type: "text/plain" }).mimeType, "text/plain; charset=utf-8");
  assert.equal(classifyManusGenericAttachment({ filename: "result.json" }).kind, "json");
  assert.equal(classifyManusGenericAttachment({ filename: "project.zip" }).kind, "zip");
  assert.equal(classifyManusGenericAttachment({ filename: "app.apk" }).kind, "apk");
  assert.equal(classifyManusGenericAttachment({ filename: "notes.bin" }), null);
});

test("keeps image and video attachments out of the generic-file path", () => {
  assert.equal(classifyManusGenericAttachment({ filename: "render.png", content_type: "image/png" }), null);
  assert.equal(classifyManusGenericAttachment({ filename: "clip.mp4", content_type: "video/mp4" }), null);
});

test("sanitizes path components without losing Unicode filenames", () => {
  assert.equal(safeManusFilename("../reports\\build.log", "fallback.txt"), "build.log");
  assert.equal(safeManusFilename("گزارش نهایی.log", "fallback.txt"), "گزارش نهایی.log");
  assert.equal(safeManusFilename("../../", "fallback.txt"), "fallback.txt");
});

test("validates ZIP central directory without extracting entries", () => {
  const zip = makeZip("project/readme.txt", "hello");
  assert.equal(hasZipSignature(zip), true);
  assert.deepEqual(inspectZipCentralDirectory(zip), ["project/readme.txt"]);
  const corrupt = zip.slice();
  corrupt[corrupt.length - 22] = 0;
  assert.equal(hasZipSignature(corrupt), false);
  assert.equal(hasZipSignature(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), false);
});

test("requires AndroidManifest.xml for APK attachments", () => {
  const apk = makeZip("AndroidManifest.xml", "manifest");
  const ordinaryZip = makeZip("readme.txt", "hello");
  assert.ok(inspectZipCentralDirectory(apk).includes("AndroidManifest.xml"));
  assert.ok(!inspectZipCentralDirectory(ordinaryZip).includes("AndroidManifest.xml"));
});

test("builds safe RFC 5987 download disposition for Persian filenames", () => {
  const header = contentDispositionAttachment("گزارش نهایی.log");
  assert.match(header, /^attachment; filename=/);
  assert.match(header, /filename\*=UTF-8''/);
  assert.match(header, /%DA%AF/);
});

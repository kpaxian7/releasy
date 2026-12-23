import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { readIpaVersions } from "../electron/adapters/apple/builds.js";
import { parsePlistStrings, readZipEntry } from "../electron/services/archive.js";

function buildZipArchive(entries, { useZip64 = false, comment = "" } = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const method = entry.deflate ? 8 : 0;
    const compBuf = method === 8 ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(0, 10);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compBuf);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt32LE(0, 12);
    cdHeader.writeUInt32LE(0, 16);
    cdHeader.writeUInt32LE(compBuf.length, 20);
    cdHeader.writeUInt32LE(rawBuf.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const cdOffset = offset;
  const commentBuf = Buffer.from(comment, "utf8");

  if (!useZip64) {
    const eocd = Buffer.alloc(22 + commentBuf.length);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);
    eocd.writeUInt16LE(commentBuf.length, 20);
    commentBuf.copy(eocd, 22);
    return Buffer.concat([...localParts, cdBuf, eocd]);
  }

  const zip64Offset = cdOffset + cdBuf.length;
  const zip64Eocd = Buffer.alloc(56);
  zip64Eocd.writeUInt32LE(0x06064b50, 0);
  zip64Eocd.writeBigUInt64LE(44n, 4);
  zip64Eocd.writeUInt16LE(45, 12);
  zip64Eocd.writeUInt16LE(45, 14);
  zip64Eocd.writeBigUInt64LE(BigInt(entries.length), 24);
  zip64Eocd.writeBigUInt64LE(BigInt(entries.length), 32);
  zip64Eocd.writeBigUInt64LE(BigInt(cdBuf.length), 40);
  zip64Eocd.writeBigUInt64LE(BigInt(cdOffset), 48);

  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeUInt32LE(0, 4);
  locator.writeBigUInt64LE(BigInt(zip64Offset), 8);
  locator.writeUInt32LE(1, 16);

  const eocd = Buffer.alloc(22 + commentBuf.length);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0xffff, 8);
  eocd.writeUInt16LE(0xffff, 10);
  eocd.writeUInt32LE(0xffffffff, 12);
  eocd.writeUInt32LE(0xffffffff, 16);
  eocd.writeUInt16LE(commentBuf.length, 20);
  commentBuf.copy(eocd, 22);

  return Buffer.concat([...localParts, cdBuf, zip64Eocd, locator, eocd]);
}

function buildBinaryPlist(dictEntries) {
  // Objects: [0] = root dict, [1..N] = keys, [N+1..2N] = values
  const count = dictEntries.length;
  const objects = [];
  const dictHeader = Buffer.alloc(1 + count * 2);
  dictHeader[0] = 0xd0 | count;
  for (let i = 0; i < count; i += 1) {
    dictHeader[1 + i] = 1 + i;
    dictHeader[1 + count + i] = 1 + count + i;
  }
  objects.push(dictHeader);

  const encodeAscii = (str) => {
    const body = Buffer.from(str, "latin1");
    if (body.length < 15) {
      return Buffer.concat([Buffer.from([0x50 | body.length]), body]);
    }
    return Buffer.concat([Buffer.from([0x5f, 0x10, body.length]), body]);
  };

  for (const [k] of dictEntries) objects.push(encodeAscii(k));
  for (const [, v] of dictEntries) objects.push(encodeAscii(v));

  const header = Buffer.from("bplist00", "latin1");
  const offsets = [];
  let pos = header.length;
  for (const obj of objects) {
    offsets.push(pos);
    pos += obj.length;
  }
  const offsetTableOffset = pos;
  const offsetTable = Buffer.from(offsets);

  const trailer = Buffer.alloc(32);
  trailer[6] = 1; // offsetSize = 1 byte
  trailer[7] = 1; // refSize = 1 byte
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(0n, 16); // topObject = 0
  trailer.writeBigUInt64BE(BigInt(offsetTableOffset), 24);

  return Buffer.concat([header, ...objects, offsetTable, trailer]);
}

test("parsePlistStrings reads top-level XML Info.plist strings and ignores nested dicts", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <!-- <key>CFBundleShortVersionString</key><string>0.0.1</string> -->
  <plist version="1.0">
  <dict>
    <key>CFBundleName</key>
    <string>Releasy &amp; Co</string>
    <key>UIRequiredDeviceCapabilities</key>
    <array><string>arm64</string></array>
    <key>NestedBlock</key>
    <dict>
      <key>CFBundleShortVersionString</key>
      <string>9.9.9</string>
    </dict>
    <key>CFBundleShortVersionString</key>
    <string>2.4.1</string>
    <key>CFBundleVersion</key>
    <string>20401</string>
  </dict>
  </plist>`;

  const parsed = parsePlistStrings(Buffer.from(xml, "utf8"));
  assert.equal(parsed.CFBundleName, "Releasy & Co");
  assert.equal(parsed.CFBundleShortVersionString, "2.4.1");
  assert.equal(parsed.CFBundleVersion, "20401");
});

test("parsePlistStrings reads binary bplist00 dictionaries", () => {
  const bplist = buildBinaryPlist([
    ["CFBundleShortVersionString", "3.1.0"],
    ["CFBundleVersion", "42"]
  ]);
  const parsed = parsePlistStrings(bplist);
  assert.equal(parsed.CFBundleShortVersionString, "3.1.0");
  assert.equal(parsed.CFBundleVersion, "42");
});

test("readZipEntry & readIpaVersions support deflate, ZIP64 central directory, and zip comments", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-zip-"));
  try {
    const bplist = buildBinaryPlist([
      ["CFBundleShortVersionString", "1.8.5"],
      ["CFBundleVersion", "1085"]
    ]);
    const zipBytes = buildZipArchive(
      [
        { name: "Payload/Demo.app/PkgInfo", data: "APPL????", deflate: false },
        { name: "Payload/Demo.app/Info.plist", data: bplist, deflate: true }
      ],
      { useZip64: true, comment: "Releasy ZIP64 test archive" }
    );
    const ipaPath = path.join(tempDir, "Demo.ipa");
    await fs.writeFile(ipaPath, zipBytes);

    const entry = await readZipEntry(ipaPath, (name) => name.endsWith("PkgInfo"));
    assert.equal(entry?.data.toString("utf8"), "APPL????");

    const ver = await readIpaVersions(ipaPath);
    assert.deepEqual(ver, {
      ok: true,
      cfBundleShortVersionString: "1.8.5",
      cfBundleVersion: "1085"
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

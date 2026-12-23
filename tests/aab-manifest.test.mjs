import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { readAabVersions } from "../electron/adapters/google/bundles.js";

function encodeVarint(num) {
  let n = BigInt(num);
  const bytes = [];
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) b |= 0x80;
    bytes.push(b);
  } while (n > 0n);
  return Buffer.from(bytes);
}

function pbVarint(fieldNo, value) {
  return Buffer.concat([encodeVarint((fieldNo << 3) | 0), encodeVarint(value)]);
}

function pbBytes(fieldNo, buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, "utf8");
  return Buffer.concat([encodeVarint((fieldNo << 3) | 2), encodeVarint(data.length), data]);
}

function buildProtoAndroidManifest({ versionCode, versionName }) {
  // XmlAttribute for versionCode (resource_id = 0x0101021b, compiled_item.prim.int_decimal)
  const codePrim = pbVarint(6, versionCode);
  const codeItem = pbBytes(7, codePrim);
  const codeAttr = Buffer.concat([
    pbBytes(2, "versionCode"),
    pbVarint(5, 0x0101021b),
    pbBytes(6, codeItem)
  ]);

  // XmlAttribute for versionName (resource_id = 0x0101021c, value = versionName)
  const nameAttr = Buffer.concat([
    pbBytes(2, "versionName"),
    pbBytes(3, versionName),
    pbVarint(5, 0x0101021c)
  ]);

  // XmlElement { name(2)="manifest", attribute(4)=codeAttr, attribute(4)=nameAttr }
  const element = Buffer.concat([
    pbBytes(2, "manifest"),
    pbBytes(4, codeAttr),
    pbBytes(4, nameAttr)
  ]);

  // XmlNode { element(1)=element }
  return pbBytes(1, element);
}

function buildSingleEntryZip(entryName, payload) {
  const nameBuf = Buffer.from(entryName, "utf8");
  const compBuf = zlib.deflateRawSync(payload);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(payload.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const cdOffset = 30 + nameBuf.length + compBuf.length;
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compBuf.length, 20);
  cdHeader.writeUInt32LE(payload.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, nameBuf, compBuf, cdHeader, nameBuf, eocd]);
}

test("readAabVersions extracts versionCode and versionName from protobuf AndroidManifest.xml", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-aab-"));
  try {
    const manifestProto = buildProtoAndroidManifest({ versionCode: 30512, versionName: "3.5.12" });
    const aabPath = path.join(tempDir, "app-release.aab");
    await fs.writeFile(aabPath, buildSingleEntryZip("base/manifest/AndroidManifest.xml", manifestProto));

    const parsed = await readAabVersions(aabPath);
    assert.deepEqual(parsed, {
      ok: true,
      versionCode: 30512,
      versionName: "3.5.12"
    });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("readAabVersions fails gracefully when manifest entry is missing", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-test-aab-bad-"));
  try {
    const aabPath = path.join(tempDir, "invalid.aab");
    await fs.writeFile(aabPath, buildSingleEntryZip("base/dex/classes.dex", Buffer.from("dex")));
    const parsed = await readAabVersions(aabPath);
    assert.equal(parsed.ok, false);
    assert.match(parsed.reason, /AndroidManifest\.xml not found/);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

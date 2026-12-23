import fs from "node:fs/promises";
import zlib from "node:zlib";
import { promisify } from "node:util";

/**
 * 安装包(IPA/AAB 均为 zip)的最小读取:只读中央目录与目标条目,不解整包、不依赖系统 unzip/plutil,
 * Windows 上同样可用。支持 stored/deflate 两种压缩方式与 ZIP64 目录(条目数 > 65535 或包 > 4GB)。
 */

const inflateRaw = promisify(zlib.inflateRaw);

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const MAX_CD_BYTES = 64 * 1024 * 1024;
const MAX_ENTRY_BYTES = 16 * 1024 * 1024;

async function readAt(handle, position, length) {
  if (!Number.isFinite(position) || !Number.isFinite(length) || position < 0 || length < 0) {
    throw new Error("invalid archive read range");
  }
  const buffer = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const { bytesRead } = await handle.read(buffer, total, length - total, position + total);
    if (bytesRead <= 0) break;
    total += bytesRead;
  }
  return buffer.subarray(0, total);
}

async function readCentralDirectory(handle, fileSize) {
  // 多留 20 字节容纳 ZIP64 EOCD Locator，避免最大 65535 字节注释时把 Locator 截掉
  const tailSize = Math.min(fileSize, 22 + 20 + 0xffff);
  const tailStart = fileSize - tailSize;
  const tail = await readAt(handle, tailStart, tailSize);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === EOCD_SIG && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip archive (end of central directory not found)");

  let entryCount = tail.readUInt16LE(eocd + 10);
  let cdSize = tail.readUInt32LE(eocd + 12);
  let cdOffset = tail.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locator = eocd - 20;
    if (locator >= 0 && tail.readUInt32LE(locator) === ZIP64_LOCATOR_SIG) {
      const zip64Offset = Number(tail.readBigUInt64LE(locator + 8));
      if (!Number.isSafeInteger(zip64Offset) || zip64Offset < 0 || zip64Offset + 56 > fileSize) {
        throw new Error("invalid ZIP64 end of central directory offset");
      }
      const record = await readAt(handle, zip64Offset, 56);
      if (record.length < 56 || record.readUInt32LE(0) !== ZIP64_EOCD_SIG) {
        throw new Error("invalid ZIP64 end of central directory");
      }
      entryCount = Number(record.readBigUInt64LE(32));
      cdSize = Number(record.readBigUInt64LE(40));
      cdOffset = Number(record.readBigUInt64LE(48));
    }
  }

  if (
    !Number.isSafeInteger(cdOffset) ||
    !Number.isSafeInteger(cdSize) ||
    cdOffset < 0 ||
    cdSize < 0 ||
    cdSize > MAX_CD_BYTES ||
    cdOffset + cdSize > fileSize
  ) {
    throw new Error("invalid zip central directory bounds");
  }

  const directory = await readAt(handle, cdOffset, cdSize);
  const entries = [];
  let pos = 0;
  for (let i = 0; i < entryCount && pos + 46 <= directory.length; i += 1) {
    if (directory.readUInt32LE(pos) !== CENTRAL_SIG) break;
    const method = directory.readUInt16LE(pos + 10);
    let compressedSize = directory.readUInt32LE(pos + 20);
    let uncompressedSize = directory.readUInt32LE(pos + 24);
    const nameLength = directory.readUInt16LE(pos + 28);
    const extraLength = directory.readUInt16LE(pos + 30);
    const commentLength = directory.readUInt16LE(pos + 32);
    let localOffset = directory.readUInt32LE(pos + 42);
    if (pos + 46 + nameLength + extraLength > directory.length) break;
    const name = directory.subarray(pos + 46, pos + 46 + nameLength).toString("utf8");
    // ZIP64 扩展字段(0x0001):按「原始大小、压缩大小、本地头偏移」顺序,只出现值为 0xffffffff 的项
    const extra = directory.subarray(pos + 46 + nameLength, pos + 46 + nameLength + extraLength);
    for (let e = 0; e + 4 <= extra.length; ) {
      const id = extra.readUInt16LE(e);
      const size = extra.readUInt16LE(e + 2);
      const fieldEnd = Math.min(e + 4 + size, extra.length);
      if (id === 0x0001) {
        let p = e + 4;
        if (uncompressedSize === 0xffffffff && p + 8 <= fieldEnd) {
          uncompressedSize = Number(extra.readBigUInt64LE(p));
          p += 8;
        }
        if (compressedSize === 0xffffffff && p + 8 <= fieldEnd) {
          compressedSize = Number(extra.readBigUInt64LE(p));
          p += 8;
        }
        if (localOffset === 0xffffffff && p + 8 <= fieldEnd) {
          localOffset = Number(extra.readBigUInt64LE(p));
        }
      }
      e += 4 + size;
    }
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readEntryData(handle, entry, fileSize) {
  if (!Number.isSafeInteger(entry.localOffset) || entry.localOffset < 0 || entry.localOffset + 30 > fileSize) {
    throw new Error(`invalid local header offset for ${entry.name}`);
  }
  const header = await readAt(handle, entry.localOffset, 30);
  if (header.length < 30 || header.readUInt32LE(0) !== LOCAL_SIG) {
    throw new Error(`invalid local header for ${entry.name}`);
  }
  const dataStart = entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  if (
    !Number.isSafeInteger(entry.compressedSize) ||
    entry.compressedSize < 0 ||
    entry.compressedSize > MAX_ENTRY_BYTES ||
    dataStart + entry.compressedSize > fileSize
  ) {
    throw new Error(`entry ${entry.name} exceeds allowed bounds`);
  }
  const raw = await readAt(handle, dataStart, entry.compressedSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRaw(raw, { maxOutputLength: MAX_ENTRY_BYTES });
  throw new Error(`unsupported zip compression method ${entry.method} for ${entry.name}`);
}

/**
 * 读取 zip 中第一个匹配的条目。matcher 为条目名或谓词;多个匹配时取 pick 选中的那个(默认第一个)。
 * @returns {Promise<{ name: string, data: Buffer } | null>}
 */
export async function readZipEntry(filePath, matcher, pick = (list) => list[0]) {
  const handle = await fs.open(filePath, "r");
  try {
    const { size } = await handle.stat();
    const entries = await readCentralDirectory(handle, size);
    const test = typeof matcher === "function" ? matcher : (name) => name === matcher;
    const matches = entries.filter((entry) => test(entry.name));
    const entry = matches.length ? pick(matches) : null;
    if (!entry) return null;
    return { name: entry.name, data: await readEntryData(handle, entry, size) };
  } finally {
    await handle.close();
  }
}

// ===== plist:二进制(bplist00)与 XML 两种格式,只取顶层字典里的字符串值 =====

function readSizedInt(buf, offset, size) {
  if (offset < 0 || size <= 0 || size > 8 || offset + size > buf.length) {
    throw new Error("binary plist integer out of bounds");
  }
  let value = 0;
  for (let i = 0; i < size; i += 1) value = value * 256 + buf[offset + i];
  return value;
}

function parseBinaryPlistTopStrings(buf) {
  const trailer = buf.length - 32;
  if (trailer < 8) throw new Error("binary plist too short");
  const offsetSize = buf[trailer + 6];
  const refSize = buf[trailer + 7];
  const objectCount = Number(buf.readBigUInt64BE(trailer + 8));
  const topObject = Number(buf.readBigUInt64BE(trailer + 16));
  const offsetTable = Number(buf.readBigUInt64BE(trailer + 24));
  if (
    offsetSize < 1 ||
    offsetSize > 8 ||
    refSize < 1 ||
    refSize > 8 ||
    !Number.isSafeInteger(objectCount) ||
    objectCount <= 0 ||
    topObject >= objectCount ||
    !Number.isSafeInteger(offsetTable) ||
    offsetTable < 8 ||
    offsetTable + objectCount * offsetSize > trailer
  ) {
    throw new Error("invalid binary plist trailer");
  }
  const offsetOf = (index) => {
    if (index < 0 || index >= objectCount) throw new Error("binary plist index out of range");
    const pos = readSizedInt(buf, offsetTable + index * offsetSize, offsetSize);
    if (pos < 8 || pos >= offsetTable) throw new Error("binary plist object offset out of range");
    return pos;
  };

  // 长度编码:低 4 位 < 15 时即长度,否则紧跟一个 int 对象(0x1N,2^N 字节)
  const lengthAt = (pos) => {
    const info = buf[pos] & 0x0f;
    if (info !== 0x0f) return { length: info, start: pos + 1 };
    if (pos + 1 >= offsetTable) throw new Error("binary plist length out of bounds");
    const intSize = 1 << (buf[pos + 1] & 0x0f);
    return { length: readSizedInt(buf, pos + 2, intSize), start: pos + 2 + intSize };
  };

  const readString = (index) => {
    if (index >= objectCount) return null;
    const pos = offsetOf(index);
    const type = buf[pos] >> 4;
    if (type === 0x5) {
      const { length, start } = lengthAt(pos);
      if (start + length > offsetTable) throw new Error("binary plist latin1 string out of bounds");
      return buf.subarray(start, start + length).toString("latin1");
    }
    if (type === 0x6) {
      const { length, start } = lengthAt(pos);
      const byteLength = length * 2;
      if (start + byteLength > offsetTable) throw new Error("binary plist utf16 string out of bounds");
      return Buffer.from(buf.subarray(start, start + byteLength)).swap16().toString("utf16le");
    }
    if (type === 0x7) {
      const { length, start } = lengthAt(pos);
      if (start + length > offsetTable) throw new Error("binary plist utf8 string out of bounds");
      return buf.subarray(start, start + length).toString("utf8");
    }
    return null;
  };

  const topPos = offsetOf(topObject);
  if (buf[topPos] >> 4 !== 0xd) throw new Error("binary plist root is not a dictionary");
  const { length: count, start } = lengthAt(topPos);
  if (count > objectCount || start + count * 2 * refSize > offsetTable) {
    throw new Error("binary plist root dictionary out of bounds");
  }
  const result = {};
  for (let i = 0; i < count; i += 1) {
    const key = readString(readSizedInt(buf, start + i * refSize, refSize));
    const value = readString(readSizedInt(buf, start + (count + i) * refSize, refSize));
    if (typeof key === "string" && typeof value === "string") result[key] = value;
  }
  return result;
}

function decodeXmlEntities(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseXmlPlistTopStrings(text) {
  // 先去掉注释，再按 <dict>/<array> 嵌套深度只采集顶层 <dict>（depth === 1）里的 key->string，
  // 避免嵌套字典（如 AppIntents / CFBundleDocumentTypes）的同名键覆盖顶层版本号。
  const cleaned = text.replace(/<!--[\s\S]*?-->/g, "");
  const result = {};
  const tokenRe =
    /<(dict|array)\s*\/>|<(\/?)(dict|array)\b[^>]*>|<key>([^<]*)<\/key>|<string>([^<]*)<\/string>|<string\s*\/>|<([a-zA-Z0-9_-]+)(?:\s[^>]*)?\/?>/g;
  let depth = 0;
  let pendingKey = null;
  let match;
  while ((match = tokenRe.exec(cleaned))) {
    const [, selfContainer, closingSlash, containerTag, keyText, stringText, otherTag] = match;
    if (selfContainer) {
      pendingKey = null;
      continue;
    }
    if (containerTag) {
      if (closingSlash) {
        depth = Math.max(0, depth - 1);
      } else {
        depth += 1;
      }
      pendingKey = null;
      continue;
    }
    if (keyText !== undefined) {
      pendingKey = depth === 1 ? decodeXmlEntities(keyText) : null;
      continue;
    }
    if (stringText !== undefined) {
      if (depth === 1 && pendingKey !== null && !(pendingKey in result)) {
        result[pendingKey] = decodeXmlEntities(stringText);
      }
      pendingKey = null;
      continue;
    }
    if (match[0].startsWith("<string")) {
      if (depth === 1 && pendingKey !== null && !(pendingKey in result)) {
        result[pendingKey] = "";
      }
      pendingKey = null;
      continue;
    }
    if (otherTag && !otherTag.startsWith("?")) {
      // 紧跟 <key> 的是非 <string> 值（如 <true/>、<integer>、<date>）时清空 pendingKey
      if (depth === 1 && pendingKey !== null && otherTag !== "plist") {
        pendingKey = null;
      }
    }
  }
  return result;
}

/** 解析 plist 顶层字典里的字符串值(Info.plist 版本号等)。 */
export function parsePlistStrings(buf) {
  if (buf.subarray(0, 8).toString("latin1") === "bplist00") return parseBinaryPlistTopStrings(buf);
  return parseXmlPlistTopStrings(buf.toString("utf8"));
}

import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { getElectronModule } from "./electronRuntime.js";

const nativeImage = getElectronModule()?.nativeImage || null;

/**
 * 截图文件的读取与上传前处理。步骤 03 上传的是用户在别处做好的图片文件:
 * 渲染层只拿到路径、尺寸和缩略图,原图由主进程在同步时读取。
 *
 * 两个商店都不接受带 alpha 通道的图(App Store Connect 会以 IMAGE_ALPHA_NOT_ALLOWED 拒收,
 * Google Play 要求 JPEG 或不带 alpha 的 24 位 PNG),而设计工具导出的 PNG 多半是 RGBA。
 * 这里在上传前把 alpha 通道无损去掉(像素与色彩描述文件原样保留),用户不用回去重新导出。
 */

const inflate = promisify(zlib.inflate);
const deflate = promisify(zlib.deflate);

/** 步骤 03 接受的图片扩展名:两个商店只收 PNG 和 JPEG。 */
export const STORE_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);
export const MAX_STORE_IMAGE_BYTES = 30 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// 去掉 alpha 重写 IHDR/IDAT 后，仅按白名单保留安全辅助块（色彩配置、物理尺寸、文本/时间元信息）。
// 显式丢弃 iDOT（Apple 并行解码旧 IDAT 偏移表，原样复制会损坏 Xcode/macOS 截图）、APNG（acTL/fcTL/fdAT）
// 以及与旧色深/透明通道绑定的 tRNS/bKGD/sBIT/hIST。
const PNG_SAFE_ANCILLARY_CHUNKS = new Set([
  "iCCP",
  "sRGB",
  "gAMA",
  "cHRM",
  "pHYs",
  "cICP",
  "mDCV",
  "cLLI",
  "eXIf",
  "tEXt",
  "zTXt",
  "iTXt",
  "tIME"
]);
const MAX_PNG_DIMENSION = 16384;

function isPng(bytes) {
  return bytes.length > 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE);
}

function isJpeg(bytes) {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function readPngChunks(bytes) {
  const chunks = [];
  let offset = 8;
  let hasIdat = false;
  let hasIend = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error("truncated PNG chunk");
    chunks.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset = end;
    if (type === "IDAT") hasIdat = true;
    if (type === "IEND") {
      hasIend = true;
      break;
    }
  }
  if (!hasIdat || !hasIend) throw new Error("incomplete PNG (missing IDAT or IEND)");
  return chunks;
}

function readPngHeader(chunks) {
  const ihdr = chunks[0];
  if (!ihdr || ihdr.type !== "IHDR" || ihdr.data.length !== 13) throw new Error("missing PNG header");
  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const compression = ihdr.data[10];
  const filter = ihdr.data[11];
  if (width === 0 || height === 0 || compression !== 0 || filter !== 0) {
    throw new Error("invalid PNG header dimensions or methods");
  }
  return {
    width,
    height,
    bitDepth: ihdr.data[8],
    colorType: ihdr.data[9],
    interlace: ihdr.data[12]
  };
}

/** JPEG 的像素尺寸在 SOF 段里(SOF0–SOF15,除去 DHT / JPG / DAC 三个同号段)。 */
function readJpegSize(bytes) {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) break; // 字节填充 / EOI / 扫描数据开始
    // 无长度字段的标记
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (length < 8) return null;
      const height = bytes.readUInt16BE(offset + 5);
      const width = bytes.readUInt16BE(offset + 7);
      if (width === 0 || height === 0) return null;
      return { height, width };
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * 只读文件头,得到格式、像素尺寸、是否带 alpha。认不出的内容返回 null
 * (按内容判断而不是扩展名:改过后缀的 webp / heic 会在这里被挡下)。
 */
export function readImageInfo(bytes) {
  if (isPng(bytes)) {
    try {
      const chunks = readPngChunks(bytes);
      const header = readPngHeader(chunks);
      const hasAlpha =
        header.colorType === 4 || header.colorType === 6 || chunks.some((chunk) => chunk.type === "tRNS");
      return { format: "png", width: header.width, height: header.height, hasAlpha };
    } catch {
      return null;
    }
  }
  if (isJpeg(bytes)) {
    const size = readJpegSize(bytes);
    return size ? { format: "jpeg", width: size.width, height: size.height, hasAlpha: false } : null;
  }
  return null;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(...buffers) {
  let crc = 0xffffffff;
  for (const buffer of buffers) {
    for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(head.subarray(4), data), 0);
  return Buffer.concat([head, data, tail]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** 就地还原一行的滤波:row 是去掉滤波字节后的行数据,prev 是已还原的上一行(首行为全 0)。 */
function unfilterRow(filter, row, prev, bpp) {
  const length = row.length;
  if (filter === 0) return;
  for (let i = 0; i < length; i += 1) {
    const a = i >= bpp ? row[i - bpp] : 0;
    const b = prev[i];
    const c = i >= bpp ? prev[i - bpp] : 0;
    let predicted;
    if (filter === 1) predicted = a;
    else if (filter === 2) predicted = b;
    else if (filter === 3) predicted = (a + b) >> 1;
    else if (filter === 4) predicted = paeth(a, b, c);
    else throw new Error(`unsupported PNG filter ${filter}`);
    row[i] = (row[i] + predicted) & 0xff;
  }
}

/** 给一行选滤波并写入 out(首字节是滤波类型)。按「残差绝对值之和最小」选,这是 PNG 编码器的通用做法。 */
function filterRow(row, prev, bpp, out, outOffset, scratch) {
  const length = row.length;
  let best = 0;
  let bestSum = Infinity;
  for (let filter = 0; filter < 5; filter += 1) {
    const target = scratch[filter];
    let sum = 0;
    for (let i = 0; i < length; i += 1) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let predicted = 0;
      if (filter === 1) predicted = a;
      else if (filter === 2) predicted = b;
      else if (filter === 3) predicted = (a + b) >> 1;
      else if (filter === 4) predicted = paeth(a, b, c);
      const value = (row[i] - predicted) & 0xff;
      target[i] = value;
      sum += value < 128 ? value : 256 - value;
      if (sum >= bestSum) break;
    }
    if (sum < bestSum) {
      bestSum = sum;
      best = filter;
    }
  }
  out[outOffset] = best;
  out.set(scratch[best].subarray(0, length), outOffset + 1);
}

/** stripPngAlpha 解压后的像素数据上限(7680×7680 的 16 位 RGBA 约 472 MB) */
const MAX_PNG_RAW_BYTES = 1024 * 1024 * 1024;

/**
 * 无损去掉 PNG 的 alpha 通道:RGBA → RGB、灰度+alpha → 灰度,8 位与 16 位都支持。
 * 不透明的像素原样保留;带透明度的像素按白底合成(商店里的截图本就不该有透明区域)。
 * 色彩描述文件(iCCP / sRGB / gAMA / cHRM)等辅助块原样带过去,颜色不会变。
 * 隔行扫描、调色板加透明色这类少见的形式不处理,返回 null 由调用方改用 JPEG。
 */
export async function stripPngAlpha(bytes) {
  const chunks = readPngChunks(bytes);
  const header = readPngHeader(chunks);
  const { width, height, bitDepth, colorType, interlace } = header;
  if (interlace !== 0) return null;
  if (colorType !== 4 && colorType !== 6) return null;
  if (bitDepth !== 8 && bitDepth !== 16) return null;
  if (width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION) return null;

  const sampleBytes = bitDepth / 8;
  const inChannels = colorType === 6 ? 4 : 2;
  const outChannels = inChannels - 1;
  const inBpp = inChannels * sampleBytes;
  const outBpp = outChannels * sampleBytes;
  const inStride = width * inBpp;
  const outStride = width * outBpp;

  // 解压结果与工作缓冲区总内存均受上限约束，避免极端长宽比（如 250M×1）绕过单次检查造成 OOM
  const expected = (inStride + 1) * height;
  const outBytes = (outStride + 1) * height;
  const workingMemory = expected + outBytes + 7 * outStride + inStride;
  if (expected > MAX_PNG_RAW_BYTES || workingMemory > MAX_PNG_RAW_BYTES) return null;
  const raw = await inflate(
    Buffer.concat(chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data)),
    { maxOutputLength: expected }
  );
  if (raw.length < expected) throw new Error("PNG image data is shorter than its header says");

  const maxSample = bitDepth === 8 ? 255 : 65535;
  const out = Buffer.alloc((outStride + 1) * height);
  const scratch = Array.from({ length: 5 }, () => new Uint8Array(outStride));
  let prevIn = new Uint8Array(inStride);
  let prevOut = new Uint8Array(outStride);
  let curOut = new Uint8Array(outStride);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (inStride + 1);
    const row = new Uint8Array(raw.buffer, raw.byteOffset + rowStart + 1, inStride);
    unfilterRow(raw[rowStart], row, prevIn, inBpp);
    for (let x = 0; x < width; x += 1) {
      const src = x * inBpp;
      const dst = x * outBpp;
      const alphaOffset = src + outBpp;
      const alpha = sampleBytes === 1 ? row[alphaOffset] : (row[alphaOffset] << 8) | row[alphaOffset + 1];
      if (alpha === maxSample) {
        for (let i = 0; i < outBpp; i += 1) curOut[dst + i] = row[src + i];
        continue;
      }
      for (let channel = 0; channel < outChannels; channel += 1) {
        const at = src + channel * sampleBytes;
        const sample = sampleBytes === 1 ? row[at] : (row[at] << 8) | row[at + 1];
        const blended = Math.round((sample * alpha + maxSample * (maxSample - alpha)) / maxSample);
        if (sampleBytes === 1) {
          curOut[dst + channel] = blended;
        } else {
          curOut[dst + channel * 2] = blended >> 8;
          curOut[dst + channel * 2 + 1] = blended & 0xff;
        }
      }
    }
    filterRow(curOut, prevOut, outBpp, out, y * (outStride + 1), scratch);
    prevIn = row;
    const swap = prevOut;
    prevOut = curOut;
    curOut = swap;
  }

  const ihdr = Buffer.from(chunks[0].data);
  ihdr[9] = colorType === 6 ? 2 : 0;
  const parts = [PNG_SIGNATURE, pngChunk("IHDR", ihdr)];
  let imageWritten = false;
  for (const chunk of chunks.slice(1)) {
    if (chunk.type === "IEND") break;
    if (chunk.type === "IDAT") {
      if (!imageWritten) parts.push(pngChunk("IDAT", await deflate(out, { level: 6 })));
      imageWritten = true;
      continue;
    }
    const safeChunk = PNG_SAFE_ANCILLARY_CHUNKS.has(chunk.type) || (chunk.type === "PLTE" && colorType === 6);
    if (!safeChunk) continue;
    parts.push(pngChunk(chunk.type, chunk.data));
  }
  parts.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/**
 * 把解码后的图按白底合成。Chromium 编码 JPEG 时把透明处当成黑色,而 stripPngAlpha 是按白底合成的:
 * 缩略图和 JPEG 兜底先过这里,预览、兜底和正常路径三处的底色才一致。没有透明像素时原样返回。
 */
function flattenOnWhite(image) {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  if (!width || !height || bitmap.length !== width * height * 4) return image;
  let touched = false;
  for (let i = 0; i < bitmap.length; i += 4) {
    const alpha = bitmap[i + 3];
    if (alpha === 255) continue;
    // 位图的颜色已经乘过 alpha:白底合成就是每个通道加上 (255 - alpha)
    const white = 255 - alpha;
    bitmap[i] = Math.min(255, bitmap[i] + white);
    bitmap[i + 1] = Math.min(255, bitmap[i + 1] + white);
    bitmap[i + 2] = Math.min(255, bitmap[i + 2] + white);
    bitmap[i + 3] = 255;
    touched = true;
  }
  return touched ? nativeImage.createFromBitmap(bitmap, { width, height }) : image;
}

// 失败时带一个 code,渲染层据此显示本地化的提示:
// extension = 不是 PNG/JPEG 扩展名;missing = 文件不在了;tooLarge = 超过 30 MB;invalid = 内容不是 PNG/JPEG
async function readStoreImage(filePath) {
  if (!filePath || typeof filePath !== "string") {
    return { ok: /** @type {const} */ (false), code: "missing", reason: "missing file path", missing: false };
  }
  const extension = path.extname(filePath).toLowerCase().replace(".", "");
  if (!STORE_IMAGE_EXTENSIONS.has(extension)) {
    return { ok: /** @type {const} */ (false), code: "extension", reason: "only PNG and JPEG files can be uploaded", missing: false };
  }
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) {
    return { ok: /** @type {const} */ (false), code: "missing", reason: "file not found (moved or deleted?)", missing: true };
  }
  if (stat.size > MAX_STORE_IMAGE_BYTES) {
    return { ok: /** @type {const} */ (false), code: "tooLarge", reason: "file is larger than 30 MB", missing: false };
  }
  let bytes;
  try {
    bytes = await fs.readFile(filePath);
  } catch (err) {
    if (err?.code === "ENOENT") {
      return { ok: /** @type {const} */ (false), code: "missing", reason: "file not found (moved or deleted?)", missing: true };
    }
    return { ok: /** @type {const} */ (false), code: "invalid", reason: err?.message || "failed to read image file", missing: false };
  }
  if (bytes.length > MAX_STORE_IMAGE_BYTES) {
    return { ok: /** @type {const} */ (false), code: "tooLarge", reason: "file is larger than 30 MB", missing: false };
  }
  const info = readImageInfo(bytes);
  if (!info) {
    return { ok: /** @type {const} */ (false), code: "invalid", reason: "not a valid PNG or JPEG image", missing: false };
  }
  return { ok: /** @type {const} */ (true), bytes, info, size: bytes.length };
}

/** 读一张待上传图片的尺寸并生成缩略图(渲染层用来展示和按尺寸归类)。 */
export async function inspectStoreImage(filePath) {
  const fileName = path.basename(String(filePath || ""));
  const read = await readStoreImage(filePath);
  if (!read.ok) return { ok: false, filePath, fileName, code: read.code, reason: read.reason };
  const { bytes, info } = read;
  let previewDataUrl = "";
  if (!nativeImage) {
    return { ok: false, filePath, fileName, code: "invalid", reason: "Electron nativeImage unavailable" };
  }
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) {
    return { ok: false, filePath, fileName, code: "invalid", reason: "corrupt or unreadable PNG/JPEG image" };
  }
  try {
    const targetWidth = Math.min(info.width, info.width >= info.height ? 640 : 360);
    const thumb = image.resize({ width: targetWidth, quality: "good" });
    previewDataUrl = `data:image/jpeg;base64,${(info.hasAlpha ? flattenOnWhite(thumb) : thumb).toJPEG(82).toString("base64")}`;
  } catch {
    // 缩略图生成失败不影响上传:界面显示占位
  }
  return {
    ok: true,
    filePath,
    fileName,
    width: info.width,
    height: info.height,
    bytes: read.size,
    format: info.format,
    hasAlpha: info.hasAlpha,
    previewDataUrl
  };
}

/**
 * 读出要发给商店的字节。带 alpha 的 PNG 先无损去掉 alpha;处理不了的少见形式改成高质量 JPEG(同样按白底合成)。
 * 返回的 fileName 的扩展名与实际内容一致(两个适配器按它决定 MIME 类型)。
 */
export async function prepareStoreImage(filePath) {
  const read = await readStoreImage(filePath);
  if (!read.ok) return read;
  const { bytes, info } = read;
  const baseName = path.basename(filePath, path.extname(filePath));
  if (info.format === "jpeg") {
    return { ok: /** @type {const} */ (true), bytes, fileName: `${baseName}.jpg`, mimeType: "image/jpeg", width: info.width, height: info.height };
  }
  if (!info.hasAlpha) {
    return { ok: /** @type {const} */ (true), bytes, fileName: `${baseName}.png`, mimeType: "image/png", width: info.width, height: info.height };
  }
  const stripped = await stripPngAlpha(bytes).catch(() => null);
  if (stripped) {
    return { ok: /** @type {const} */ (true), bytes: stripped, fileName: `${baseName}.png`, mimeType: "image/png", width: info.width, height: info.height };
  }
  if (!nativeImage) {
    return { ok: /** @type {const} */ (false), reason: "could not decode this PNG to remove its alpha channel", missing: false };
  }
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) {
    return { ok: /** @type {const} */ (false), reason: "could not decode this PNG to remove its alpha channel", missing: false };
  }
  return {
    ok: /** @type {const} */ (true),
    bytes: flattenOnWhite(image).toJPEG(95),
    fileName: `${baseName}.jpg`,
    mimeType: "image/jpeg",
    width: info.width,
    height: info.height
  };
}

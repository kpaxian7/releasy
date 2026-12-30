import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceIconPath = path.join(rootDir, "electron", "assets", "icon.png");
const outDir = path.join(rootDir, "build-resources");

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** @param {Buffer} buf */
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @param {string} type
 * @param {Buffer} data
 */
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * @param {number} a
 * @param {number} b
 * @param {number} c
 */
function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decodes an 8-bit RGBA PNG into raw RGBA pixels.
 * @param {Buffer} png
 */
function decodeRgbaPng(png) {
  if (png.subarray(0, 8).compare(PNG_SIG) !== 0) {
    throw new Error("Invalid PNG signature");
  }
  let width = 0;
  let height = 0;
  const idatParts = [];
  let offset = 8;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("ascii");
    const data = png.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      if (bitDepth !== 8 || colorType !== 6) {
        throw new Error(`Expected 8-bit RGBA PNG, got depth=${bitDepth} colorType=${colorType}`);
      }
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  const inflated = zlib.inflateSync(Buffer.concat(idatParts));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);
  let srcOff = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[srcOff];
    srcOff += 1;
    const rowStart = y * stride;
    const prevRowStart = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const raw = inflated[srcOff + x];
      const left = x >= bpp ? pixels[rowStart + x - bpp] : 0;
      const up = y > 0 ? pixels[prevRowStart + x] : 0;
      const upLeft = y > 0 && x >= bpp ? pixels[prevRowStart + x - bpp] : 0;
      let val = raw;
      if (filter === 1) val = (raw + left) & 0xff;
      else if (filter === 2) val = (raw + up) & 0xff;
      else if (filter === 3) val = (raw + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      pixels[rowStart + x] = val;
    }
    srcOff += stride;
  }
  return { width, height, pixels };
}

/**
 * Encodes raw 8-bit RGBA pixels into a standard PNG buffer.
 * @param {number} width
 * @param {number} height
 * @param {Buffer} pixels
 */
function encodeRgbaPng(width, height, pixels) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const dstRow = y * (1 + stride);
    raw[dstRow] = 0;
    pixels.copy(raw, dstRow + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIG,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

/**
 * Packs multiple square PNG buffers into a Windows Vista+ multi-resolution .ico file.
 * @param {Array<{ size: number; png: Buffer }>} frames
 */
function buildIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(frames.length, 4);

  const dirEntries = Buffer.alloc(frames.length * 16);
  let dataOffset = 6 + dirEntries.length;
  for (let i = 0; i < frames.length; i += 1) {
    const { size, png } = frames[i];
    const entryOff = i * 16;
    dirEntries[entryOff] = size >= 256 ? 0 : size;
    dirEntries[entryOff + 1] = size >= 256 ? 0 : size;
    dirEntries[entryOff + 2] = 0;
    dirEntries[entryOff + 3] = 0;
    dirEntries.writeUInt16LE(1, entryOff + 4); // color planes
    dirEntries.writeUInt16LE(32, entryOff + 6); // bits per pixel
    dirEntries.writeUInt32LE(png.length, entryOff + 8);
    dirEntries.writeUInt32LE(dataOffset, entryOff + 12);
    dataOffset += png.length;
  }
  return Buffer.concat([header, dirEntries, ...frames.map((item) => item.png)]);
}

/**
 * Resizes a PNG using macOS sips.
 * @param {string} src
 * @param {number} size
 * @param {string} dest
 */
function sipsResize(src, size, dest) {
  execFileSync("sips", ["-z", String(size), String(size), src, "--out", dest], {
    stdio: "ignore"
  });
}

async function main() {
  await fs.mkdir(outDir, { recursive: true });
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "releasy-icons-"));
  try {
    // 1. Standard 1024x1024 PNG (Linux & general fallback)
    const targetPngPath = path.join(outDir, "icon.png");
    await fs.copyFile(sourceIconPath, targetPngPath);

    // 2. Windows multi-size .ico (16, 24, 32, 48, 64, 128, 256)
    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    const icoFrames = [];
    for (const size of icoSizes) {
      const resizedPath = path.join(tmpDir, `win-${size}.png`);
      sipsResize(sourceIconPath, size, resizedPath);
      const png = await fs.readFile(resizedPath);
      icoFrames.push({ size, png });
    }
    const icoBuffer = buildIco(icoFrames);
    await fs.writeFile(path.join(outDir, "icon.ico"), icoBuffer);

    // 3. macOS HIG-proportioned .icns (824x824 squircle centered in 1024x1024 transparent canvas)
    const innerSize = 824;
    const canvasSize = 1024;
    const pad = Math.floor((canvasSize - innerSize) / 2);
    const innerPath = path.join(tmpDir, "mac-inner-824.png");
    sipsResize(sourceIconPath, innerSize, innerPath);
    const innerDecoded = decodeRgbaPng(await fs.readFile(innerPath));
    const canvasPixels = Buffer.alloc(canvasSize * canvasSize * 4);
    for (let y = 0; y < innerSize; y += 1) {
      const srcStart = y * innerSize * 4;
      const dstStart = ((y + pad) * canvasSize + pad) * 4;
      innerDecoded.pixels.copy(canvasPixels, dstStart, srcStart, srcStart + innerSize * 4);
    }
    const macMasterPath = path.join(tmpDir, "mac-master-1024.png");
    await fs.writeFile(macMasterPath, encodeRgbaPng(canvasSize, canvasSize, canvasPixels));

    const iconsetDir = path.join(tmpDir, "Releasy.iconset");
    await fs.mkdir(iconsetDir, { recursive: true });
    const iconsetSpecs = [
      { name: "icon_16x16.png", size: 16 },
      { name: "icon_16x16@2x.png", size: 32 },
      { name: "icon_32x32.png", size: 32 },
      { name: "icon_32x32@2x.png", size: 64 },
      { name: "icon_128x128.png", size: 128 },
      { name: "icon_128x128@2x.png", size: 256 },
      { name: "icon_256x256.png", size: 256 },
      { name: "icon_256x256@2x.png", size: 512 },
      { name: "icon_512x512.png", size: 512 },
      { name: "icon_512x512@2x.png", size: 1024 }
    ];
    for (const spec of iconsetSpecs) {
      const dest = path.join(iconsetDir, spec.name);
      if (spec.size === 1024) {
        await fs.copyFile(macMasterPath, dest);
      } else {
        sipsResize(macMasterPath, spec.size, dest);
      }
    }
    execFileSync("iconutil", ["-c", "icns", iconsetDir, "-o", path.join(outDir, "icon.icns")], {
      stdio: "inherit"
    });
    console.info("[icons] generated build-resources/icon.icns, icon.ico, and icon.png");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[icons] failed:", err);
  process.exitCode = 1;
});

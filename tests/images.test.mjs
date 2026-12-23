import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import { readImageInfo, stripPngAlpha } from "../electron/services/images.js";

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildRgbaPng({ width, height, pixels, extraChunks = [] }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixels[y * width + x];
      const offset = y * (stride + 1) + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }

  return Buffer.concat([
    PNG_SIG,
    makePngChunk("IHDR", ihdr),
    ...extraChunks.map((c) => makePngChunk(c.type, c.data)),
    makePngChunk("IDAT", zlib.deflateSync(raw)),
    makePngChunk("IEND", Buffer.alloc(0))
  ]);
}

function buildMinimalJpeg(width, height) {
  // SOI (FF D8) + APP0 JFIF + SOF0 (FF C0) + EOI (FF D9)
  const sof0 = Buffer.alloc(11);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(9, 2); // segment length
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // components
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof0, Buffer.from([0xff, 0xd9])]);
}

test("readImageInfo parses RGBA PNG and JPEG dimensions accurately", () => {
  const png = buildRgbaPng({
    width: 2,
    height: 1,
    pixels: [
      [255, 0, 0, 255],
      [0, 0, 255, 128]
    ]
  });
  assert.deepEqual(readImageInfo(png), {
    format: "png",
    width: 2,
    height: 1,
    hasAlpha: true
  });

  const jpeg = buildMinimalJpeg(1290, 2796);
  assert.deepEqual(readImageInfo(jpeg), {
    format: "jpeg",
    width: 1290,
    height: 2796,
    hasAlpha: false
  });
});

test("stripPngAlpha removes alpha channel on white background, preserves sRGB, and drops iDOT", async () => {
  const rgba = buildRgbaPng({
    width: 2,
    height: 1,
    pixels: [
      [200, 100, 50, 255], // opaque: unchanged
      [0, 0, 0, 0] // transparent: becomes pure white [255, 255, 255]
    ],
    extraChunks: [
      { type: "sRGB", data: Buffer.from([0]) },
      { type: "iDOT", data: Buffer.alloc(28) }
    ]
  });

  const stripped = await stripPngAlpha(rgba);
  assert.ok(Buffer.isBuffer(stripped));

  const info = readImageInfo(stripped);
  assert.deepEqual(info, {
    format: "png",
    width: 2,
    height: 1,
    hasAlpha: false
  });

  assert.ok(stripped.includes(Buffer.from("sRGB", "ascii")), "safe sRGB chunk must be preserved");
  assert.ok(!stripped.includes(Buffer.from("iDOT", "ascii")), "unsafe Apple iDOT chunk must be dropped");
});

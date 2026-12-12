import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import {
  compressPng,
  encodeIndexedPng,
  quantizeRgba,
  stripPngMetadata,
} from "../src/lib/png-compression.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const parseChunks = (bytes: Uint8Array) => {
  assert.deepEqual(Array.from(bytes.subarray(0, 8)), PNG_SIGNATURE);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Array<{
    type: string;
    data: Uint8Array;
    raw: Uint8Array;
  }> = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const storedCrc = view.getUint32(offset + 8 + length, false);
    const calcCrc =
      zlib.crc32(bytes.subarray(offset + 4, offset + 8 + length)) >>> 0;
    assert.equal(storedCrc, calcCrc, `CRC mismatch for ${type}`);
    chunks.push({
      type,
      data,
      raw: bytes.subarray(offset, offset + 12 + length),
    });
    offset += 12 + length;
  }
  return chunks;
};

const makeChunk = (type: string, data: Uint8Array): Uint8Array => {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
  chunk.set(data, 8);
  view.setUint32(
    8 + data.length,
    zlib.crc32(chunk.subarray(4, 8 + data.length)) >>> 0,
    false
  );
  return chunk;
};

test("quantizeRgba + encodeIndexedPng keeps transparency and valid 2-bit chunks", async () => {
  const width = 4;
  const height = 2;
  const rgba = new Uint8ClampedArray([
    0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 0, 0, 0, 0, 255,
    0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255,
  ]);

  const { palette, indices } = quantizeRgba(rgba, 128);
  assert.equal(palette.length, 4);
  assert.equal(palette[0][3], 0);

  const blob = await encodeIndexedPng(width, height, palette, indices);
  assert.equal(blob.type, "image/png");

  const chunks = parseChunks(new Uint8Array(await blob.arrayBuffer()));
  assert.deepEqual(
    chunks.map((c) => c.type),
    ["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]
  );
  assert.equal(chunks[0].data[8], 2);
  assert.equal(chunks[0].data[9], 3);
  assert.deepEqual(Array.from(chunks[2].data), [0, 128]);
  assert.equal(
    zlib.inflateSync(chunks[3].data).length,
    height * (1 + Math.ceil(width / 4))
  );
});

test("quantizeRgba median-cut caps palette size and keeps alpha=0 pixels transparent", async () => {
  const width = 32;
  const height = 32;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (i % 7 === 0) {
      rgba[o] = 123;
      rgba[o + 1] = 45;
      rgba[o + 2] = 67;
      rgba[o + 3] = 0;
    } else {
      rgba[o] = (i * 13) & 255;
      rgba[o + 1] = (i * 29) & 255;
      rgba[o + 2] = (i * 47) & 255;
      rgba[o + 3] = i % 5 === 0 ? 180 : 255;
    }
  }

  const { palette, indices } = quantizeRgba(rgba, 16);
  assert.ok(palette.length <= 16);
  assert.deepEqual(palette[0], [0, 0, 0, 0]);
  for (let i = 0; i < width * height; i++) {
    if (i % 7 === 0) assert.equal(palette[indices[i]][3], 0);
  }

  const blob = await encodeIndexedPng(width, height, palette, indices);
  const chunks = parseChunks(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(chunks[0].data[8], 4);
  assert.equal(
    zlib.inflateSync(chunks[3].data).length,
    height * (1 + Math.ceil(width / 2))
  );
});

test("stripPngMetadata removes tEXt chunks and rejects truncated input", async () => {
  const { palette, indices } = quantizeRgba(
    new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 255]),
    16
  );
  const baseBytes = new Uint8Array(
    await (await encodeIndexedPng(2, 1, palette, indices)).arrayBuffer()
  );
  const chunks = parseChunks(baseBytes);
  const textChunk = makeChunk("tEXt", new TextEncoder().encode("Author\0Test"));

  const withText = Buffer.concat([
    baseBytes.subarray(0, 8),
    ...chunks.slice(0, -1).map((c) => c.raw),
    textChunk,
    chunks[chunks.length - 1].raw,
  ]);
  const stripped = stripPngMetadata(
    new Uint8Array(withText.buffer, withText.byteOffset, withText.byteLength)
  );
  assert.ok(stripped !== null);
  const strippedChunks = parseChunks(
    new Uint8Array(await stripped.arrayBuffer())
  );
  assert.deepEqual(
    strippedChunks.map((c) => c.type),
    ["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]
  );
  assert.equal(
    stripPngMetadata(new Uint8Array(baseBytes.subarray(0, 20))),
    null
  );
});

test("compressPng preserves APNG animation chunks at 100% resolution", async () => {
  const { palette, indices } = quantizeRgba(
    new Uint8ClampedArray([0, 0, 0, 0, 255, 0, 0, 255]),
    16
  );
  const baseBytes = new Uint8Array(
    await (await encodeIndexedPng(2, 1, palette, indices)).arrayBuffer()
  );
  const chunks = parseChunks(baseBytes);
  const actlData = new Uint8Array(8);
  new DataView(actlData.buffer).setUint32(0, 2, false);
  const actlChunk = makeChunk("acTL", actlData);
  const textChunk = makeChunk(
    "tEXt",
    new TextEncoder().encode("Comment\0Frame")
  );

  const apngBuffer = Buffer.concat([
    baseBytes.subarray(0, 8),
    chunks[0].raw,
    actlChunk,
    textChunk,
    ...chunks.slice(1).map((c) => c.raw),
  ]);
  const apngFile = new File([apngBuffer], "anim.png", { type: "image/png" });

  const kept = await compressPng(apngFile, 60, 100, false);
  assert.equal(kept, apngFile);

  const cleaned = await compressPng(apngFile, 60, 100, true);
  const cleanedChunks = parseChunks(
    new Uint8Array(await cleaned.arrayBuffer())
  );
  assert.ok(cleanedChunks.some((c) => c.type === "acTL"));
  assert.ok(!cleanedChunks.some((c) => c.type === "tEXt"));
});

// Palette-quantized PNG encoder for images with transparency.
// Adapted from lancelotly's work in bugraceylan/image-compressor#6.
export const scaleImageDimension = (value: number, scale: number) =>
  scale < 100 ? Math.max(1, Math.round((value * scale) / 100)) : value;

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

// Critical and rendering-essential chunks; drops tEXt/zTXt/iTXt/eXIf/tIME metadata.
const KEPT_PNG_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "iCCP",
  "cICP",
  "mDCv",
  "cLLi",
  "bKGD",
  "pHYs",
  "acTL",
  "fcTL",
  "fdAT",
]);

type Rgba = [number, number, number, number];

interface ColorBucket {
  key: number;
  rSum: number;
  gSum: number;
  bSum: number;
  aSum: number;
  count: number;
  r: number;
  g: number;
  b: number;
  a: number;
  allOpaque: boolean;
}

interface ColorBox {
  items: ColorBucket[];
  totalCount: number;
  splitChannel: 0 | 1 | 2 | 3;
  score: number;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (bytes: Uint8Array, start = 0, end = bytes.length): number => {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
};

const makeChunk = (
  type: string,
  data: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> => {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk, 4, 8 + data.length), false);
  return chunk;
};

const compressDeflate = async (
  data: Uint8Array<ArrayBuffer>
): Promise<Uint8Array<ArrayBuffer>> => {
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

const hasPngSignature = (bytes: Uint8Array): boolean => {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
};

const inspectPng = (
  bytes: Uint8Array<ArrayBuffer>
): { stripped: Blob; animated: boolean } | null => {
  if (!hasPngSignature(bytes)) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array<ArrayBuffer>[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let animated = false;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const end = offset + 12 + length;
    if (end > bytes.length) return null;

    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    if (type === "acTL") animated = true;
    if (KEPT_PNG_CHUNKS.has(type)) {
      parts.push(bytes.subarray(offset, end));
    }
    offset = end;
    if (type === "IEND") {
      return { stripped: new Blob(parts, { type: "image/png" }), animated };
    }
  }

  return null;
};

/** Returns the PNG without metadata chunks, or null if it cannot be parsed safely. */
export const stripPngMetadata = (bytes: Uint8Array<ArrayBuffer>): Blob | null =>
  inspectPng(bytes)?.stripped ?? null;

const maxColorsForQuality = (quality: number): number => {
  if (quality >= 80) return 256;
  if (quality >= 60) return 128;
  if (quality >= 40) return 64;
  if (quality >= 20) return 32;
  return 16;
};

const makeBox = (items: ColorBucket[]): ColorBox => {
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;
  let aMin = 255;
  let aMax = 0;
  let totalCount = 0;

  for (const b of items) {
    if (b.r < rMin) rMin = b.r;
    if (b.r > rMax) rMax = b.r;
    if (b.g < gMin) gMin = b.g;
    if (b.g > gMax) gMax = b.g;
    if (b.b < bMin) bMin = b.b;
    if (b.b > bMax) bMax = b.b;
    if (b.a < aMin) aMin = b.a;
    if (b.a > aMax) aMax = b.a;
    totalCount += b.count;
  }

  const rSpan = (rMax - rMin) * 2;
  const gSpan = (gMax - gMin) * 4;
  const bSpan = bMax - bMin;
  const aSpan = (aMax - aMin) * 4;

  let splitChannel: 0 | 1 | 2 | 3 = 1;
  let maxRange = gSpan;
  if (rSpan > maxRange) {
    maxRange = rSpan;
    splitChannel = 0;
  }
  if (bSpan > maxRange) {
    maxRange = bSpan;
    splitChannel = 2;
  }
  if (aSpan > maxRange) {
    maxRange = aSpan;
    splitChannel = 3;
  }

  const score =
    items.length > 1 && maxRange > 0 ? maxRange * Math.log2(totalCount + 1) : 0;

  return { items, totalCount, splitChannel, score };
};

const channelOf = (b: ColorBucket, channel: 0 | 1 | 2 | 3): number => {
  if (channel === 0) return b.r;
  if (channel === 1) return b.g;
  if (channel === 2) return b.b;
  return b.a;
};

const sortPaletteByAlpha = (
  palette: Rgba[]
): { sorted: Rgba[]; remap: Uint8Array } => {
  const order = palette.map((_, idx) => idx);
  order.sort((a, b) => palette[a][3] - palette[b][3]);
  const remap = new Uint8Array(palette.length);
  const sorted = order.map((oldIdx, newIdx) => {
    remap[oldIdx] = newIdx;
    return palette[oldIdx];
  });
  return { sorted, remap };
};

export const quantizeRgba = (
  data: Uint8ClampedArray,
  maxColors: number
): { palette: Rgba[]; indices: Uint8Array<ArrayBuffer> } => {
  const pixelCount = data.length >>> 2;
  const indices = new Uint8Array(pixelCount);
  if (pixelCount === 0) {
    return { palette: [[0, 0, 0, 0]], indices };
  }

  const exactColors = new Map<number, number>();
  const exactPalette: Rgba[] = [];
  let tooManyColors = false;

  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const a = data[o + 3];
    const key =
      a === 0
        ? 0
        : ((data[o] << 24) | (data[o + 1] << 16) | (data[o + 2] << 8) | a) >>>
          0;
    let idx = exactColors.get(key);
    if (idx === undefined) {
      if (exactPalette.length >= maxColors) {
        tooManyColors = true;
        break;
      }
      idx = exactPalette.length;
      exactColors.set(key, idx);
      exactPalette.push(
        a === 0 ? [0, 0, 0, 0] : [data[o], data[o + 1], data[o + 2], a]
      );
    }
    indices[i] = idx;
  }

  if (!tooManyColors) {
    const { sorted, remap } = sortPaletteByAlpha(exactPalette);
    for (let i = 0; i < pixelCount; i++) {
      indices[i] = remap[indices[i]];
    }
    return { palette: sorted, indices };
  }

  const bucketMap = new Map<number, ColorBucket>();
  let hasFullyTransparent = false;

  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a === 0) {
      hasFullyTransparent = true;
      continue;
    }
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    // Keep fully opaque pixels (a === 255) in their own alpha bucket so solid
    // areas never become translucent when averaged with semi-transparent edges.
    const a5 = a === 255 ? 31 : Math.min(30, a >> 3);
    const key = ((r >> 3) << 15) | ((g >> 3) << 10) | ((b >> 3) << 5) | a5;
    const existing = bucketMap.get(key);
    if (existing) {
      existing.rSum += r;
      existing.gSum += g;
      existing.bSum += b;
      existing.aSum += a;
      existing.count++;
    } else {
      bucketMap.set(key, {
        key,
        rSum: r,
        gSum: g,
        bSum: b,
        aSum: a,
        count: 1,
        r: 0,
        g: 0,
        b: 0,
        a: 0,
        allOpaque: a === 255,
      });
    }
  }

  const buckets = Array.from(bucketMap.values());
  for (const bucket of buckets) {
    bucket.r = Math.round(bucket.rSum / bucket.count);
    bucket.g = Math.round(bucket.gSum / bucket.count);
    bucket.b = Math.round(bucket.bSum / bucket.count);
    bucket.a = bucket.allOpaque
      ? 255
      : Math.max(1, Math.round(bucket.aSum / bucket.count));
  }

  const targetBoxes = hasFullyTransparent ? maxColors - 1 : maxColors;
  const boxes: ColorBox[] = buckets.length > 0 ? [makeBox(buckets)] : [];

  while (boxes.length < targetBoxes) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].score > bestScore) {
        bestScore = boxes[i].score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;

    const box = boxes[bestIdx];
    const ch = box.splitChannel;
    box.items.sort((a, b) => channelOf(a, ch) - channelOf(b, ch));

    const half = box.totalCount / 2;
    let acc = 0;
    let splitAt = 1;
    for (let i = 0; i < box.items.length - 1; i++) {
      acc += box.items[i].count;
      if (acc >= half) {
        splitAt = Math.max(1, i + 1);
        break;
      }
      splitAt = i + 1;
    }

    boxes[bestIdx] = makeBox(box.items.slice(0, splitAt));
    boxes.push(makeBox(box.items.slice(splitAt)));
  }

  const rawPalette: Rgba[] = hasFullyTransparent ? [[0, 0, 0, 0]] : [];
  for (const box of boxes) {
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let aSum = 0;
    let allOpaque = true;
    for (const bucket of box.items) {
      rSum += bucket.rSum;
      gSum += bucket.gSum;
      bSum += bucket.bSum;
      aSum += bucket.aSum;
      if (!bucket.allOpaque) allOpaque = false;
    }
    const total = box.totalCount;
    rawPalette.push([
      Math.round(rSum / total),
      Math.round(gSum / total),
      Math.round(bSum / total),
      allOpaque ? 255 : Math.max(1, Math.round(aSum / total)),
    ]);
  }

  const { sorted: palette } = sortPaletteByAlpha(rawPalette);
  const firstOpaqueOrTranslucent = hasFullyTransparent ? 1 : 0;
  const bucketToPalette = new Map<number, number>();

  for (const bucket of buckets) {
    let bestIdx = firstOpaqueOrTranslucent;
    let bestDist = Infinity;
    for (let i = firstOpaqueOrTranslucent; i < palette.length; i++) {
      const p = palette[i];
      const dr = bucket.r - p[0];
      const dg = bucket.g - p[1];
      const db = bucket.b - p[2];
      const da = bucket.a - p[3];
      const dist = 2 * dr * dr + 4 * dg * dg + db * db + 4 * da * da;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    bucketToPalette.set(bucket.key, bestIdx);
  }

  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a === 0) {
      indices[i] = 0;
      continue;
    }
    const a5 = a === 255 ? 31 : Math.min(30, a >> 3);
    const key =
      ((data[o] >> 3) << 15) |
      ((data[o + 1] >> 3) << 10) |
      ((data[o + 2] >> 3) << 5) |
      a5;
    indices[i] = bucketToPalette.get(key) ?? firstOpaqueOrTranslucent;
  }

  return { palette, indices };
};

export const encodeIndexedPng = async (
  width: number,
  height: number,
  palette: Rgba[],
  indices: Uint8Array
): Promise<Blob> => {
  const bitDepth =
    palette.length <= 2
      ? 1
      : palette.length <= 4
        ? 2
        : palette.length <= 16
          ? 4
          : 8;
  const pixelsPerByte = 8 / bitDepth;
  const rowDataBytes = Math.ceil(width / pixelsPerByte);
  const stride = 1 + rowDataBytes;
  const raw = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type: None
    const srcStart = y * width;
    if (bitDepth === 8) {
      raw.set(indices.subarray(srcStart, srcStart + width), rowStart + 1);
    } else {
      for (let x = 0; x < width; x++) {
        const byteIdx = rowStart + 1 + Math.floor(x / pixelsPerByte);
        const shift = 8 - bitDepth * ((x % pixelsPerByte) + 1);
        raw[byteIdx] |= indices[srcStart + x] << shift;
      }
    }
  }

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = bitDepth;
  ihdrData[9] = 3; // indexed-color
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const plteData = new Uint8Array(palette.length * 3);
  let lastAlphaIndex = -1;
  for (let i = 0; i < palette.length; i++) {
    plteData[i * 3] = palette[i][0];
    plteData[i * 3 + 1] = palette[i][1];
    plteData[i * 3 + 2] = palette[i][2];
    if (palette[i][3] < 255) lastAlphaIndex = i;
  }

  const chunks: Uint8Array<ArrayBuffer>[] = [
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdrData),
    makeChunk("PLTE", plteData),
  ];

  if (lastAlphaIndex >= 0) {
    const trnsData = new Uint8Array(lastAlphaIndex + 1);
    for (let i = 0; i <= lastAlphaIndex; i++) {
      trnsData[i] = palette[i][3];
    }
    chunks.push(makeChunk("tRNS", trnsData));
  }

  chunks.push(makeChunk("IDAT", await compressDeflate(raw)));
  chunks.push(makeChunk("IEND", new Uint8Array(0)));

  return new Blob(chunks, { type: "image/png" });
};

const canvasToPngBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG canvas."));
    }, "image/png");
  });

export const compressPng = async (
  file: File,
  quality: number,
  scale: number,
  stripMetadata: boolean
): Promise<Blob> => {
  const parsed =
    scale === 100 ? inspectPng(new Uint8Array(await file.arrayBuffer())) : null;

  // Keep APNG animation intact at 100% resolution instead of flattening to frame 0.
  if (parsed?.animated) {
    return stripMetadata ? parsed.stripped : file;
  }

  if (quality === 100 && scale === 100) {
    if (!stripMetadata) return file;
    if (parsed) return parsed.stripped;
  }

  const bitmap = await createImageBitmap(file);
  let encoded: Blob;
  try {
    const width = scaleImageDimension(bitmap.width, scale);
    const height = scaleImageDimension(bitmap.height, scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Could not create 2D canvas context.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);

    try {
      if (quality < 100) {
        const { data } = ctx.getImageData(0, 0, width, height);
        const { palette, indices } = quantizeRgba(
          data,
          maxColorsForQuality(quality)
        );
        encoded = await encodeIndexedPng(width, height, palette, indices);
      } else {
        encoded = await canvasToPngBlob(canvas);
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }

  let fallback: Blob | null = null;
  if (scale === 100 && !stripMetadata) {
    fallback = file;
  } else if (scale === 100) {
    fallback = parsed?.stripped ?? null;
  }

  if (fallback && encoded.size >= fallback.size) {
    return fallback;
  }
  return encoded;
};

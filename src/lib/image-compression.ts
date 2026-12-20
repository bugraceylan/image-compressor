import Compressor from "compressorjs";
import JSZip from "jszip";
import type {
  CompressedImage,
  SourceResolution,
} from "../types/image-compressor";
import { getFileRelativePath } from "./file-validation";
import { compressOfficeFile, isOfficeFile } from "./office-compression";
import { compressPdfFile, isPdfFile } from "./pdf-compression";
import { compressPng, scaleImageDimension } from "./png-compression";
import { stripJpegMetadata } from "./strip-jpeg-metadata";
import {
  compressVideoFile,
  isVideoFile,
  readVideoResolution,
  scaleVideoDimension,
} from "./video-compression";

// Output size for the resolution slider preview, matching what compression produces.
export const getScaledResolution = (
  source: SourceResolution,
  scale: number
) => {
  const scaleOf =
    source.kind === "video" ? scaleVideoDimension : scaleImageDimension;
  return {
    width: scaleOf(source.width, scale),
    height: scaleOf(source.height, scale),
  };
};

export const readFileResolution = async (
  file: File
): Promise<SourceResolution | null> => {
  if (isOfficeFile(file) || isPdfFile(file)) return null;
  if (isVideoFile(file)) {
    const size = await readVideoResolution(file);
    return size ? { ...size, kind: "video" } : null;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    return width && height ? { width, height, kind: "image" } : null;
  } catch {
    return null;
  }
};

// Only PNGs that actually use transparency stay PNG; opaque ones (photos,
// screenshots) are much smaller as JPEG.
const hasTransparency = async (file: File) => {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    canvas.width = 0;
    canvas.height = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) return true;
    }
    return false;
  } finally {
    bitmap.close();
  }
};

// JSZip writes DOS timestamps from the UTC clock fields, while unzip tools read them
// as local time; copying the local fields into UTC makes extracted files show the
// user's own time. Adapted from bugraceylan/image-compressor#6.
const zipLocalDate = (date: Date) =>
  new Date(
    Date.UTC(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds()
    )
  );

export const compressImage = async (
  file: File,
  quality: number,
  scale: number,
  stripMetadata: boolean
): Promise<string> => {
  // Browsers encode PNG losslessly and ignore quality, so opaque PNG is re-encoded as
  // JPEG: it shrinks and opens everywhere (Office, Outlook). Transparent PNG never
  // gets here (see optimizeImage).
  const isPng = file.type === "image/png";

  // Scale applies to the displayed (EXIF-oriented) size: createImageBitmap reports it,
  // and compressorjs interprets maxWidth/maxHeight in the same orientation.
  let maxWidth: number | undefined;
  let maxHeight: number | undefined;
  if (scale < 100) {
    const bitmap = await createImageBitmap(file);
    maxWidth = scaleImageDimension(bitmap.width, scale);
    maxHeight = scaleImageDimension(bitmap.height, scale);
    bitmap.close();
  }

  return new Promise((resolve, reject) => {
    new Compressor(file, {
      maxWidth,
      maxHeight,
      minWidth: 0,
      minHeight: 0,
      width: undefined,
      height: undefined,
      quality: quality / 100,
      mimeType: isPng ? "image/jpeg" : "auto",
      convertSize: Infinity,
      convertTypes: [],
      // Canvas re-encoding drops all metadata; retainExif copies EXIF back (JPEG only).
      retainExif: !stripMetadata,
      // strict would hand back the original file (metadata included) when the result
      // is larger; optimizeImage applies its own size fallback instead.
      strict: false,
      success(result: Blob) {
        // compressorjs also returns the original file when canvas encoding fails.
        if (stripMetadata && result === file) {
          reject(
            new Error(`Could not re-encode ${file.name}; metadata not removed.`)
          );
          return;
        }
        const reader = new FileReader();
        reader.readAsDataURL(result);
        reader.onload = () => {
          resolve(reader.result as string);
        };
      },
      error(err: Error) {
        reject(err);
      },
    });
  });
};

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(blob);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
  });

// Compresses one image and picks the smallest acceptable output.
export const optimizeImage = async (
  file: File,
  quality: number,
  scale: number,
  stripMetadata: boolean
): Promise<{ dataUrl: string; size: number; type: string }> => {
  if (file.type === "image/png" && (await hasTransparency(file))) {
    const blob = await compressPng(file, quality, scale, stripMetadata);
    return {
      dataUrl: await readAsDataUrl(blob),
      size: blob.size,
      type: "image/png",
    };
  }

  const compressedImg = await compressImage(
    file,
    quality,
    scale,
    stripMetadata
  );
  const compressedImageSize = atob(compressedImg.split(",")[1]).length;

  // Re-encoding can make a file larger (e.g. an already-lossy image). At 100% resolution
  // fall back to the original, or when removing metadata to a losslessly cleaned JPEG
  // (PNG/WebP can only be cleaned by re-encoding). Resizing always keeps the re-encode.
  let fallback: Blob | null = null;
  if (scale === 100 && !stripMetadata) {
    fallback = file;
  } else if (scale === 100 && file.type === "image/jpeg") {
    fallback = stripJpegMetadata(new Uint8Array(await file.arrayBuffer()));
  }

  if (fallback && compressedImageSize >= fallback.size) {
    return {
      dataUrl: await readAsDataUrl(fallback),
      size: fallback.size,
      type: file.type,
    };
  }
  return {
    dataUrl: compressedImg,
    size: compressedImageSize,
    type: compressedImg.slice(5, compressedImg.indexOf(";")),
  };
};

export const processImages = async (
  files: File[],
  quality: number,
  scale: number,
  stripMetadata: boolean,
  onProgress: (progress: number) => void,
  signal?: AbortSignal
): Promise<{ compressedImages: CompressedImage[]; zipFile: Blob }> => {
  const compressedImgs: CompressedImage[] = [];
  const zip = new JSZip();
  const img = zip.folder("compressed_images");

  const optimizeToBlob = async (image: File) => {
    signal?.throwIfAborted();
    const result = await optimizeImage(image, quality, scale, stripMetadata);
    return {
      blob: await (await fetch(result.dataUrl)).blob(),
      type: result.type,
    };
  };

  let done = 0;
  const report = (fraction = 0) =>
    onProgress(Math.floor(((done + fraction) / files.length) * 100));

  // An aborted batch never reaches the UI, so its video object URLs are freed here.
  try {
    for (const file of files) {
      signal?.throwIfAborted();
      const dotIndex = file.name.lastIndexOf(".");
      const baseName =
        dotIndex !== -1 ? file.name.slice(0, dotIndex) : file.name;
      const originalExt = dotIndex !== -1 ? file.name.slice(dotIndex) : "";
      const rateOf = (size: number) =>
        (((size - file.size) / file.size) * 100).toFixed(2);
      // Files from a dropped or picked folder keep their folders inside the ZIP.
      const relativePath = getFileRelativePath(file);
      const dirPath = relativePath.includes("/")
        ? relativePath.slice(0, relativePath.lastIndexOf("/") + 1)
        : "";

      if (isVideoFile(file)) {
        const video = await compressVideoFile(
          file,
          quality,
          scale,
          stripMetadata,
          report,
          signal
        );
        const size = video.blob.size;
        const fileName =
          video.note === "unsupported" || video.note === "original"
            ? file.name
            : baseName + "-compressed" + video.extension;
        compressedImgs.push({
          fileName,
          originalImageSize: file.size,
          compressedImageSize: size,
          fileType: video.blob.type || file.type,
          // Videos are too large for data URLs; the hook revokes these when replaced.
          content: URL.createObjectURL(video.blob),
          compressionPercentage: rateOf(size),
          kind: "video",
          note: video.note,
          width: video.width,
          height: video.height,
          outputWidth: video.outputWidth,
          outputHeight: video.outputHeight,
        });
        if (video.note !== "unsupported")
          img?.file(dirPath + fileName, video.blob);
      } else if (isOfficeFile(file) || isPdfFile(file)) {
        const doc = isPdfFile(file)
          ? await compressPdfFile(
              file,
              quality,
              stripMetadata,
              async (image) => (await optimizeToBlob(image)).blob,
              signal
            )
          : await compressOfficeFile(file, stripMetadata, optimizeToBlob);
        const fileName = baseName + "-compressed" + originalExt;
        compressedImgs.push({
          fileName,
          originalImageSize: file.size,
          compressedImageSize: doc.blob.size,
          fileType: doc.blob.type || file.type,
          content: await readAsDataUrl(doc.blob),
          compressionPercentage: rateOf(doc.blob.size),
          kind: "document",
          imagesTotal: doc.imagesTotal,
          imagesCompressed: doc.imagesCompressed,
          note: doc.note,
        });
        if (doc.note !== "unreadable") img?.file(dirPath + fileName, doc.blob);
      } else {
        const result = await optimizeImage(file, quality, scale, stripMetadata);
        // PNG is re-encoded as JPEG, so the extension must follow the actual output type.
        const outputExt =
          result.type === file.type
            ? originalExt
            : "." + result.type.split("/")[1].replace("jpeg", "jpg");

        compressedImgs.push({
          fileName: baseName + "-compressed" + outputExt,
          originalImageSize: file.size,
          compressedImageSize: result.size,
          fileType: result.type,
          content: result.dataUrl,
          compressionPercentage: rateOf(result.size),
          kind: "image",
        });

        const blob = await (await fetch(result.dataUrl)).blob();
        img?.file(`${dirPath}${baseName}-compressed${outputExt}`, blob);
      }

      done++;
      report();
    }
  } catch (error) {
    for (const item of compressedImgs) {
      if (item.kind === "video") URL.revokeObjectURL(item.content);
    }
    throw error;
  }

  zip.forEach((_, entry) => {
    entry.date = zipLocalDate(entry.date);
  });
  const zipBlob = await zip.generateAsync({ type: "blob" });

  return {
    compressedImages: compressedImgs,
    zipFile: zipBlob,
  };
};

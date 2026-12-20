import { filterValidFiles } from "@/lib/file-validation";
import { processImages, readFileResolution } from "@/lib/image-compression";
import { isVideoFile } from "@/lib/video-compression";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CompressedImage,
  SourceResolution,
} from "../types/image-compressor";

// Settings are remembered per browser (adapted from bugraceylan/image-compressor#6).
const QUALITY_KEY = "compression-quality";
const SCALE_KEY = "compression-scale";
const STRIP_METADATA_KEY = "strip-metadata";
const DEFAULT_QUALITY = 60;
const DEFAULT_SCALE = 100;
const DEFAULT_STRIP_METADATA = true;

// Only values the sliders can produce are accepted.
const readStoredNumber = (
  key: string,
  fallback: number,
  min: number,
  max: number,
  step: number
) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === "") return fallback;
    const parsed = Number(raw);
    return Number.isInteger(parsed) &&
      parsed >= min &&
      parsed <= max &&
      (parsed - min) % step === 0
      ? parsed
      : fallback;
  } catch {
    return fallback;
  }
};

const readStoredBoolean = (key: string, fallback: boolean) => {
  try {
    const raw = localStorage.getItem(key);
    return raw === "true" ? true : raw === "false" ? false : fallback;
  } catch {
    return fallback;
  }
};

const writeStored = (key: string, value: number | boolean) => {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
};

export const useImageCompression = () => {
  const [compressedImages, setCompressedImages] = useState<CompressedImage[]>(
    []
  );
  const [zipFile, setZipFile] = useState<Blob | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [value, setValue] = useState<number>(() =>
    readStoredNumber(QUALITY_KEY, DEFAULT_QUALITY, 0, 100, 20)
  );
  const [scale, setScale] = useState<number>(() =>
    readStoredNumber(SCALE_KEY, DEFAULT_SCALE, 10, 100, 10)
  );
  const [stripMetadata, setStripMetadata] = useState<boolean>(() =>
    readStoredBoolean(STRIP_METADATA_KEY, DEFAULT_STRIP_METADATA)
  );
  const [sourceResolution, setSourceResolution] =
    useState<SourceResolution | null>(null);
  const [filelist, setFilelist] = useState<FileList | File[]>([]);
  const [compressProgress, setCompressProgress] = useState<number>(0);
  // Re-encoding videos is slow, so a batch with videos waits for the Start button
  // instead of compressing as soon as it is added or a setting changes.
  const [started, setStarted] = useState<boolean>(false);
  const needsStart = useMemo(
    () => Array.from(filelist as FileList | File[]).some(isVideoFile),
    [filelist]
  );

  // Stable identity: DropZone subscribes window drop listeners with it.
  const handleImageUpload = useCallback((files: FileList | File[]) => {
    const validFiles = filterValidFiles(files);
    if (validFiles.length === 0) {
      return;
    }
    setCompressedImages([]);
    setCompressProgress(0);
    setStarted(false);
    setFilelist(validFiles);
  }, []);

  const startCompression = () => setStarted(true);

  useEffect(() => {
    writeStored(QUALITY_KEY, value);
    writeStored(SCALE_KEY, scale);
    writeStored(STRIP_METADATA_KEY, stripMetadata);
  }, [value, scale, stripMetadata]);

  // A single image or video shows its size on the resolution slider.
  useEffect(() => {
    const files = Array.from(filelist as FileList | File[]);
    setSourceResolution(null);
    if (files.length !== 1) return;
    let cancelled = false;
    readFileResolution(files[0]).then((size) => {
      if (!cancelled) setSourceResolution(size);
    });
    return () => {
      cancelled = true;
    };
  }, [filelist]);

  const onImageQualityChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setValue(parseInt(event.target.value, 10));
    setStarted(false);
  };

  const onResolutionChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setScale(parseInt(event.target.value, 10));
    setStarted(false);
  };

  const onStripMetadataChange = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setStripMetadata(event.target.checked);
    setStarted(false);
  };

  // Video results hold object URLs; free them once a newer result replaces them.
  useEffect(
    () => () => {
      for (const item of compressedImages) {
        if (item.kind === "video") URL.revokeObjectURL(item.content);
      }
    },
    [compressedImages]
  );

  const resetCompression = () => {
    setValue(DEFAULT_QUALITY);
    setScale(DEFAULT_SCALE);
    setStripMetadata(DEFAULT_STRIP_METADATA);
    setCompressProgress(0);
    setCompressedImages([]);
    setStarted(false);
    setFilelist([]);
  };

  useEffect(() => {
    const filesArr = Array.from(filelist as FileList | File[]);
    if (filesArr.length === 0) {
      return;
    }
    // Results made with the previous settings would no longer match them.
    if (needsStart && !started) {
      setCompressedImages([]);
      setCompressProgress(0);
      return;
    }

    // Each slider move or upload aborts the previous run, so a stale batch
    // neither keeps burning CPU nor overwrites the newer result.
    const controller = new AbortController();
    const { signal } = controller;

    setLoading(true);
    setCompressProgress(0);
    processImages(
      filesArr,
      value,
      scale,
      stripMetadata,
      (progress) => {
        if (!signal.aborted) setCompressProgress(progress);
      },
      signal
    )
      .then(({ compressedImages, zipFile }) => {
        if (signal.aborted) return;
        setCompressedImages(compressedImages);
        setZipFile(zipFile);
      })
      .catch((error) => {
        if (!signal.aborted) console.error("Error processing images:", error);
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      setLoading(false);
    };
  }, [value, scale, stripMetadata, filelist, needsStart, started]);

  return {
    compressedImages,
    zipFile,
    loading,
    value,
    scale,
    stripMetadata,
    filelist,
    compressProgress,
    sourceResolution,
    awaitingStart: needsStart && !started && filelist.length > 0,
    handleImageUpload,
    startCompression,
    onImageQualityChange,
    onResolutionChange,
    onStripMetadataChange,
    resetCompression,
  };
};

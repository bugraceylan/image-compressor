import { filterValidFiles } from "@/lib/file-validation";
import { processImages, readFileResolution } from "@/lib/image-compression";
import { t } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type {
  CompressedImage,
  SourceResolution,
} from "../types/image-compressor";

// Settings are remembered per browser (adapted from bugraceylan/image-compressor#6).
const QUALITY_KEY = "compression-quality";
const SCALE_KEY = "compression-scale";
const STRIP_METADATA_KEY = "strip-metadata";
const AUTO_COMPRESS_KEY = "auto-compress";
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
  // With auto-compress off (header toggle, adapted from
  // bugraceylan/image-compressor#6), files and setting changes wait for the
  // Compress button, so settings can be chosen first for slow batches such as videos.
  const [autoCompress, setAutoCompress] = useState<boolean>(() =>
    readStoredBoolean(AUTO_COMPRESS_KEY, true)
  );
  // A manual run for the current files and settings was requested.
  const [started, setStarted] = useState<boolean>(false);
  // Files and settings of the results on screen, so turning auto-compress back on
  // does not redo a batch that is already up to date.
  const completedRef = useRef<{
    filelist: FileList | File[];
    value: number;
    scale: number;
    stripMetadata: boolean;
  } | null>(null);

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

  const toggleAutoCompress = () => {
    setAutoCompress((on) => {
      writeStored(AUTO_COMPRESS_KEY, !on);
      return !on;
    });
    setStarted(false);
  };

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
    completedRef.current = null;
    setFilelist([]);
  };

  const isUpToDate = () => {
    const done = completedRef.current;
    return (
      done !== null &&
      done.filelist === filelist &&
      done.value === value &&
      done.scale === scale &&
      done.stripMetadata === stripMetadata
    );
  };

  useEffect(() => {
    const filesArr = Array.from(filelist as FileList | File[]);
    if (filesArr.length === 0) {
      return;
    }
    // Manual mode keeps the previous results on screen until Compress is clicked.
    if (!autoCompress && !started) return;
    if (isUpToDate()) return;
    const params = { filelist, value, scale, stripMetadata };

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
        completedRef.current = params;
        setCompressedImages(compressedImages);
        setZipFile(zipFile);
      })
      .catch((error) => {
        if (signal.aborted) return;
        console.error("Error processing images:", error);
        toast.error(t("toast.compressFailed"));
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      setLoading(false);
    };
    // isUpToDate only reads the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, scale, stripMetadata, filelist, autoCompress, started]);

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
    autoCompress,
    // Files or setting changes are waiting for the Compress button.
    hasPendingCompression:
      !autoCompress && !started && filelist.length > 0 && !isUpToDate(),
    toggleAutoCompress,
    handleImageUpload,
    startCompression,
    onImageQualityChange,
    onResolutionChange,
    onStripMetadataChange,
    resetCompression,
  };
};

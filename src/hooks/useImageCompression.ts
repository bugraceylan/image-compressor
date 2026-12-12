import { filterValidFiles } from "@/lib/file-validation";
import { t } from "@/lib/i18n";
import { processImages, readFileResolution } from "@/lib/image-compression";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type {
  CompressedImage,
  SourceResolution,
} from "../types/image-compressor";

const AUTO_COMPRESS_STORAGE_KEY = "auto-compress";
const QUALITY_STORAGE_KEY = "compression-quality";
const SCALE_STORAGE_KEY = "compression-scale";
const STRIP_METADATA_STORAGE_KEY = "strip-metadata";

const DEFAULT_QUALITY = 60;
const DEFAULT_SCALE = 100;
const DEFAULT_STRIP_METADATA = true;

interface CompressionParams {
  filelist: FileList | File[];
  value: number;
  scale: number;
  stripMetadata: boolean;
}

const readStoredNumber = (
  key: string,
  fallback: number,
  min: number,
  max: number,
  step: number
): number => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === "") return fallback;
    const parsed = Number(raw);
    if (
      Number.isInteger(parsed) &&
      parsed >= min &&
      parsed <= max &&
      (parsed - min) % step === 0
    ) {
      return parsed;
    }
    return fallback;
  } catch {
    return fallback;
  }
};

const readStoredBoolean = (key: string, fallback: boolean): boolean => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return fallback;
  } catch {
    return fallback;
  }
};

const writeStoredSetting = (key: string, value: number | boolean): void => {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Storage blocked: the choice lasts until reload.
  }
};

const sameParams = (a: CompressionParams | null, b: CompressionParams) =>
  a !== null &&
  a.filelist === b.filelist &&
  a.value === b.value &&
  a.scale === b.scale &&
  a.stripMetadata === b.stripMetadata;

export const useImageCompression = () => {
  const [compressedImages, setCompressedImages] = useState<CompressedImage[]>(
    []
  );
  const [zipFile, setZipFile] = useState<Blob | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [value, setValue] = useState<number>(() =>
    readStoredNumber(QUALITY_STORAGE_KEY, DEFAULT_QUALITY, 0, 100, 20)
  );
  const [scale, setScale] = useState<number>(() =>
    readStoredNumber(SCALE_STORAGE_KEY, DEFAULT_SCALE, 10, 100, 10)
  );
  const [stripMetadata, setStripMetadata] = useState<boolean>(() =>
    readStoredBoolean(STRIP_METADATA_STORAGE_KEY, DEFAULT_STRIP_METADATA)
  );
  const [filelist, setFilelist] = useState<FileList | File[]>([]);
  const [compressProgress, setCompressProgress] = useState<number>(0);
  const [autoCompress, setAutoCompress] = useState<boolean>(() =>
    readStoredBoolean(AUTO_COMPRESS_STORAGE_KEY, true)
  );
  const [runParams, setRunParams] = useState<CompressionParams | null>(null);
  const [sourceResolution, setSourceResolution] =
    useState<SourceResolution | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const completedParamsRef = useRef<CompressionParams | null>(null);
  const autoCompressRef = useRef(autoCompress);

  const clearBatch = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    completedParamsRef.current = null;
    setRunParams(null);
    setLoading(false);
    setCompressedImages([]);
    setZipFile(null);
    setCompressProgress(0);
    setSourceResolution(null);
  }, []);

  const runCompression = useCallback((params: CompressionParams) => {
    const filesArr = Array.from(params.filelist);
    if (filesArr.length === 0) {
      return;
    }

    // Each slider move, upload, or manual run aborts the previous run, so a
    // stale batch neither keeps burning CPU nor overwrites the newer result.
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const { signal } = controller;

    setRunParams(params);
    setLoading(true);
    setCompressProgress(0);

    processImages(
      filesArr,
      params.value,
      params.scale,
      params.stripMetadata,
      (progress) => {
        if (!signal.aborted) setCompressProgress(progress);
      },
      signal
    )
      .then(({ compressedImages, zipFile }) => {
        if (signal.aborted) {
          for (const item of compressedImages) {
            if (item.kind === "video") URL.revokeObjectURL(item.content);
          }
          return;
        }
        completedParamsRef.current = params;
        setCompressedImages(compressedImages);
        setZipFile(zipFile);
      })
      .catch((error) => {
        if (!signal.aborted) {
          console.error("Error processing images:", error);
          toast.error(t("toast.compressFailed"));
          if (!autoCompressRef.current) {
            setRunParams(completedParamsRef.current);
          }
        }
      })
      .finally(() => {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          setLoading(false);
        }
      });
  }, []);

  // Stable identity: DropZone subscribes window drop listeners with it.
  const handleImageUpload = useCallback(
    (files: FileList | File[]) => {
      const validFiles = filterValidFiles(files);
      if (validFiles.length === 0) {
        return;
      }
      clearBatch();
      setFilelist(validFiles);
    },
    [clearBatch]
  );

  const onImageQualityChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = parseInt(event.target.value, 10);
    writeStoredSetting(QUALITY_STORAGE_KEY, next);
    setValue(next);
  };

  const onResolutionChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = parseInt(event.target.value, 10);
    writeStoredSetting(SCALE_STORAGE_KEY, next);
    setScale(next);
  };

  const onStripMetadataChange = (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const next = event.target.checked;
    writeStoredSetting(STRIP_METADATA_STORAGE_KEY, next);
    setStripMetadata(next);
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
    clearBatch();
    setValue(DEFAULT_QUALITY);
    setScale(DEFAULT_SCALE);
    setStripMetadata(DEFAULT_STRIP_METADATA);
    writeStoredSetting(QUALITY_STORAGE_KEY, DEFAULT_QUALITY);
    writeStoredSetting(SCALE_STORAGE_KEY, DEFAULT_SCALE);
    writeStoredSetting(STRIP_METADATA_STORAGE_KEY, DEFAULT_STRIP_METADATA);
    setFilelist([]);
  };

  const toggleAutoCompress = () => {
    const next = !autoCompress;
    autoCompressRef.current = next;
    writeStoredSetting(AUTO_COMPRESS_STORAGE_KEY, next);
    if (!next && controllerRef.current) {
      controllerRef.current.abort();
      controllerRef.current = null;
      setLoading(false);
      setCompressProgress(0);
      setRunParams(completedParamsRef.current);
    }
    setAutoCompress(next);
  };

  const startCompression = () => {
    runCompression({ filelist, value, scale, stripMetadata });
  };

  useEffect(() => {
    const filesArr = Array.from(filelist);
    if (filesArr.length !== 1) {
      setSourceResolution(null);
      return;
    }
    let cancelled = false;
    readFileResolution(filesArr[0]).then((resolution) => {
      if (!cancelled) setSourceResolution(resolution);
    });
    return () => {
      cancelled = true;
    };
  }, [filelist]);

  useEffect(() => {
    if (!autoCompress || filelist.length === 0) return;
    const current: CompressionParams = {
      filelist,
      value,
      scale,
      stripMetadata,
    };
    if (sameParams(runParams, current)) return;
    runCompression(current);
  }, [
    autoCompress,
    filelist,
    value,
    scale,
    stripMetadata,
    runParams,
    runCompression,
  ]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    []
  );

  const hasPendingCompression =
    !autoCompress &&
    filelist.length > 0 &&
    !sameParams(runParams, { filelist, value, scale, stripMetadata });

  return {
    compressedImages,
    zipFile,
    loading,
    value,
    scale,
    stripMetadata,
    filelist,
    compressProgress,
    autoCompress,
    hasPendingCompression,
    sourceResolution,
    handleImageUpload,
    onImageQualityChange,
    onResolutionChange,
    onStripMetadataChange,
    resetCompression,
    toggleAutoCompress,
    startCompression,
  };
};

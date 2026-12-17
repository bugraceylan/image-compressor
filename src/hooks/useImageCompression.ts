import { filterValidFiles } from "@/lib/file-validation";
import { processImages } from "@/lib/image-compression";
import { isVideoFile } from "@/lib/video-compression";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CompressedImage } from "../types/image-compressor";

export const useImageCompression = () => {
  const [compressedImages, setCompressedImages] = useState<CompressedImage[]>(
    []
  );
  const [zipFile, setZipFile] = useState<Blob | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [value, setValue] = useState<number>(60);
  const [scale, setScale] = useState<number>(100);
  const [stripMetadata, setStripMetadata] = useState<boolean>(true);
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
    setValue(60);
    setScale(100);
    setStripMetadata(true);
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
    awaitingStart: needsStart && !started && filelist.length > 0,
    handleImageUpload,
    startCompression,
    onImageQualityChange,
    onResolutionChange,
    onStripMetadataChange,
    resetCompression,
  };
};

import {
  extractDroppedFiles,
  filterValidFiles,
  MAX_FILES,
} from "@/lib/file-validation";
import { t, useT } from "@/lib/i18n";
import { FolderOpen, ImageIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDragAndDrop } from "../hooks/useDragAndDrop";
import { Button } from "./ui/button";

const SUPPORTS_FOLDER_PICKER =
  typeof HTMLInputElement !== "undefined" &&
  "webkitdirectory" in HTMLInputElement.prototype;

const confirmFolderFiles = (count: number) =>
  window.confirm(
    count === 1
      ? t("dropzone.confirmFolderOne")
      : t("dropzone.confirmFolder", { count })
  );

interface DropZoneProps {
  onFilesSelected: (files: File[]) => void;
  hasCompressedImages: boolean;
}

const DropZone = ({ onFilesSelected, hasCompressedImages }: DropZoneProps) => {
  const translate = useT();
  const folderInputRef = useRef<HTMLInputElement>(null);
  const selectionIdRef = useRef(0);
  const [isPageDragActive, setIsPageDragActive] = useState(false);

  const handleDropDataTransfer = useCallback(
    (dataTransfer: DataTransfer) => {
      const id = ++selectionIdRef.current;
      extractDroppedFiles(dataTransfer).then(({ files, hasFolder }) => {
        if (id !== selectionIdRef.current) return;
        const validFiles = filterValidFiles(files, {
          fromFolder: hasFolder,
          skipCap: hasFolder,
        });
        if (validFiles.length === 0) return;
        if (
          hasFolder &&
          !confirmFolderFiles(Math.min(validFiles.length, MAX_FILES))
        )
          return;
        onFilesSelected(validFiles);
      });
    },
    [onFilesSelected]
  );

  const {
    isDragActive,
    handleDragOver,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  } = useDragAndDrop(handleDropDataTransfer);

  const highlighted = isDragActive || isPageDragActive;

  // Files dragged or dropped anywhere on the page behave like the zone itself.
  // The zone's own handlers stop propagation, so its events never reach these.
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      e.dataTransfer?.types.includes("Files") ?? false;

    // dragenter of the next element fires before dragleave of the previous one,
    // so the count only drops to 0 when the drag leaves the page.
    let depth = 0;

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setIsPageDragActive(true);
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setIsPageDragActive(false);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // keep the browser from opening the image
      depth = 0;
      setIsPageDragActive(false);
      handleDropDataTransfer(e.dataTransfer!);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [handleDropDataTransfer]);

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    fromFolder: boolean
  ) => {
    e.preventDefault();
    if (!e.target.files) return;
    selectionIdRef.current++;
    const validFiles = filterValidFiles(e.target.files, {
      fromFolder,
      skipCap: fromFolder,
    });
    // Clear so picking the same file or folder again (e.g. after Reset) still fires onChange.
    e.target.value = "";
    if (validFiles.length === 0) return;
    if (
      fromFolder &&
      !confirmFolderFiles(Math.min(validFiles.length, MAX_FILES))
    )
      return;
    onFilesSelected(validFiles);
  };

  return (
    <div
      className={`relative flex flex-col items-center overflow-hidden rounded-xl border-2 border-dashed p-2 transition-all duration-200 ease-in-out ${
        highlighted
          ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
          : "border-gray-300 dark:border-gray-600"
      } ${hasCompressedImages ? "" : "justify-center"}`}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
    >
      <input
        multiple
        type="file"
        accept="image/jpeg,image/jpg,image/png,image/webp,.docx,.xlsx,.pptx,.pdf,application/pdf,video/*,.mp4,.m4v,.mov,.webm,.mkv"
        onChange={(e) => handleInputChange(e, false)}
        style={{ display: "none" }}
        id="file-input"
        className="sr-only"
        aria-label={translate("dropzone.upload")}
      />
      {SUPPORTS_FOLDER_PICKER && (
        <input
          ref={folderInputRef}
          multiple
          type="file"
          // Not in React's input typings; a spread skips the excess-property check.
          {...{ webkitdirectory: "" }}
          onChange={(e) => handleInputChange(e, true)}
          style={{ display: "none" }}
          id="folder-input"
          className="sr-only"
          aria-label={translate("dropzone.uploadFolder")}
        />
      )}
      <label
        htmlFor="file-input"
        className="flex w-full cursor-pointer flex-col items-center justify-center px-4 pt-3 pb-2 text-center"
      >
        <div className="mb-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border bg-white dark:bg-gray-800">
          <ImageIcon className="size-4 opacity-60" />
        </div>
        <p className="mb-1 text-base font-medium">
          {highlighted
            ? translate("dropzone.active")
            : translate("dropzone.idle")}
        </p>
        <p className="text-muted-foreground text-sm">
          JPG, PNG, WEBP, DOCX, XLSX, PPTX, PDF, MP4, MOV, WEBM
        </p>
      </label>
      {SUPPORTS_FOLDER_PICKER && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mb-2"
          onClick={() => folderInputRef.current?.click()}
        >
          <FolderOpen className="size-4" aria-hidden="true" />
          {translate("dropzone.chooseFolder")}
        </Button>
      )}
    </div>
  );
};

export default DropZone;

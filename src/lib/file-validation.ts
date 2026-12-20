import { toast } from "sonner";
import { t } from "./i18n";
import { isOfficeFile } from "./office-compression";
import { isPdfFile } from "./pdf-compression";
import { isVideoFile } from "./video-compression";

// Allowed image formats
export const ALLOWED_FORMATS = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
];

// Maximum number of files per upload
export const MAX_FILES = 1000;
const MAX_DIR_DEPTH = 32;

const droppedPaths = new WeakMap<File, string>();

export const getFileRelativePath = (file: File): string =>
  file.webkitRelativePath || droppedPaths.get(file) || "";

const readAllDirectoryEntries = (
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> =>
  new Promise((resolve) => {
    const entries: FileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(entries);
            return;
          }
          entries.push(...batch);
          readBatch();
        },
        () => resolve(entries)
      );
    };
    readBatch();
  });

const collectEntryFiles = async (
  entry: FileSystemEntry,
  files: File[],
  depth = 0
): Promise<void> => {
  if (entry.isFile) {
    await new Promise<void>((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => {
          const relativePath = entry.fullPath.replace(/^\/+/, "");
          if (relativePath) {
            droppedPaths.set(file, relativePath);
          }
          files.push(file);
          resolve();
        },
        () => resolve()
      );
    });
    return;
  }

  if (entry.isDirectory) {
    if (depth >= MAX_DIR_DEPTH) return;
    const children = await readAllDirectoryEntries(
      (entry as FileSystemDirectoryEntry).createReader()
    );
    for (const child of children) {
      await collectEntryFiles(child, files, depth + 1);
    }
  }
};

// Snapshot DataTransfer synchronously because browsers clear it after drop returns.
export const extractDroppedFiles = async (
  dataTransfer: DataTransfer
): Promise<{ files: File[]; hasFolder: boolean }> => {
  const snapshots: Array<{
    entry: FileSystemEntry | null;
    fallbackFile: File | null;
  }> = [];

  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== "file") continue;
      const entry = item.webkitGetAsEntry?.() ?? null;
      snapshots.push({
        entry,
        fallbackFile: entry ? null : item.getAsFile(),
      });
    }
  }

  if (snapshots.length === 0) {
    return {
      files: Array.from(dataTransfer.files),
      hasFolder: false,
    };
  }

  const hasFolder = snapshots.some((s) => Boolean(s.entry?.isDirectory));
  const files: File[] = [];
  for (const snapshot of snapshots) {
    if (snapshot.entry) {
      await collectEntryFiles(snapshot.entry, files);
    } else if (snapshot.fallbackFile) {
      files.push(snapshot.fallbackFile);
    }
  }

  return { files, hasFolder };
};

// Validate file type: images by MIME type, documents and videos also by extension
// (browsers often report an empty or vendor-specific type for them).
export const validateFileType = (file: File): boolean => {
  return (
    ALLOWED_FORMATS.includes(file.type.toLowerCase()) ||
    isOfficeFile(file) ||
    isPdfFile(file) ||
    isVideoFile(file)
  );
};

// Filter valid files and show error for invalid ones
export const filterValidFiles = (
  files: FileList | File[],
  options?: { fromFolder?: boolean; skipCap?: boolean }
): File[] => {
  const filesArray = Array.from(files);
  const validFiles: File[] = [];
  const invalidFiles: File[] = [];

  filesArray.forEach((file) => {
    if (validateFileType(file)) {
      validFiles.push(file);
    } else {
      invalidFiles.push(file);
    }
  });

  // Folders commonly contain hidden/metadata files (.DS_Store, Thumbs.db, .txt);
  // silently skip them when valid media exists, and only error if nothing is valid.
  const shouldShowInvalidToast = options?.fromFolder
    ? validFiles.length === 0
    : invalidFiles.length > 0;

  if (shouldShowInvalidToast) {
    const preview = invalidFiles
      .slice(0, 5)
      .map((file) => file.name)
      .join(", ");
    const description =
      invalidFiles.length > 5
        ? `${preview} (+${invalidFiles.length - 5})`
        : preview || undefined;
    toast.error(t("toast.invalidFile"), {
      description,
      duration: 5000,
      position: "top-right",
    });
  }

  // Every setting change reprocesses the whole batch in memory, so cap it.
  if (!options?.skipCap && validFiles.length > MAX_FILES) {
    toast.warning(
      t("toast.tooManyFiles", { max: MAX_FILES, count: validFiles.length }),
      { duration: 5000, position: "top-right" }
    );
    return validFiles.slice(0, MAX_FILES);
  }

  return validFiles;
};

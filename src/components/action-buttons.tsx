import { Download, RefreshCcw } from "lucide-react";
import { downloadZip } from "@/lib/download";
import { useT } from "@/lib/i18n";
import { Button } from "./ui/button";

interface ActionButtonsProps {
  zipFile: Blob | null;
  onReset: () => void;
  hasCompressedImages: boolean;
  hasFileList: boolean;
  hasPendingCompression?: boolean;
}

const ActionButtons = ({
  zipFile,
  onReset,
  hasCompressedImages,
  hasFileList,
  hasPendingCompression = false,
}: ActionButtonsProps) => {
  const t = useT();

  if (!hasFileList || (!hasCompressedImages && !hasPendingCompression)) {
    return null;
  }

  return (
    <div className="animate-fadeInFast mt-4 flex justify-end gap-x-4">
      {hasCompressedImages && (
        <Button
          type="button"
          variant="default"
          onClick={() => downloadZip(zipFile)}
        >
          <Download />
          {t("actions.downloadAll")}
        </Button>
      )}
      <Button type="button" variant="destructive" onClick={onReset}>
        <RefreshCcw />
        {t("actions.reset")}
      </Button>
    </div>
  );
};

export default ActionButtons;

import { useT } from "@/lib/i18n";
import { CirclePlay, RefreshCcw } from "lucide-react";
import { Button } from "./ui/button";

interface StartPanelProps {
  fileCount: number;
  onStart: () => void;
  onReset: () => void;
}

// Shown while a batch with videos waits to be started, so the settings can be
// checked before the slow re-encode begins.
const StartPanel = ({ fileCount, onStart, onReset }: StartPanelProps) => {
  const t = useT();

  return (
    <div className="animate-fadeInFast flex flex-col items-center gap-3 py-6 text-center md:py-10">
      <p className="text-base font-medium">
        {fileCount === 1
          ? t("start.readyOne")
          : t("start.ready", { count: fileCount })}
      </p>
      <p className="text-muted-foreground max-w-md text-sm">
        {t("start.hint")}
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Button
          size="lg"
          className="bg-orange-500 text-white hover:bg-orange-600 focus-visible:ring-orange-500/40"
          onClick={onStart}
        >
          <CirclePlay />
          {t("start.button")}
        </Button>
        <Button size="lg" variant="outline" onClick={onReset}>
          <RefreshCcw />
          {t("actions.reset")}
        </Button>
      </div>
    </div>
  );
};

export default StartPanel;

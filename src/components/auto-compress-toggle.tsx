import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { Zap, ZapOff } from "lucide-react";

interface AutoCompressToggleProps {
  enabled: boolean;
  onToggle: () => void;
}

export function AutoCompressToggle({
  enabled,
  onToggle,
}: AutoCompressToggleProps) {
  const t = useT();

  return (
    <Button
      type="button"
      variant={enabled ? "default" : "outline"}
      size="icon"
      aria-pressed={enabled}
      aria-label={t("autoCompress.toggle")}
      title={enabled ? t("autoCompress.onHint") : t("autoCompress.offHint")}
      onClick={onToggle}
    >
      {enabled ? (
        <Zap
          className="h-[1.2rem] w-[1.2rem] fill-current"
          aria-hidden="true"
        />
      ) : (
        <ZapOff
          className="text-muted-foreground h-[1.2rem] w-[1.2rem]"
          aria-hidden="true"
        />
      )}
    </Button>
  );
}

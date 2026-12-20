import { useT } from "@/lib/i18n";
import { version } from "../../package.json";

const UPSTREAM = "https://github.com/abue-ammar/image-compressor";

const Footer = () => {
  const t = useT();
  // The link sits where {link} is, so each language keeps its own word order.
  const [before, after] = t("footer.basedOn").split("{link}");

  return (
    <footer className="bg-background text-foreground border-border w-full border-t">
      <div className="container mx-auto flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
        <p className="text-muted-foreground text-xs">
          {before}
          <a
            href={UPSTREAM}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground underline underline-offset-2 transition-colors"
          >
            abue-ammar/image-compressor
          </a>
          {after}
        </p>
        <a
          href="https://github.com/bugraceylan/image-compressor"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("footer.version", { version })}
          className="text-muted-foreground hover:text-foreground text-sm transition-colors"
        >
          v{version}
        </a>
      </div>
    </footer>
  );
};

export default Footer;

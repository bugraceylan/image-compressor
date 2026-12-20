import { useEffect, useRef } from "react";
import ActionButtons from "./components/action-buttons";
import CompressedImagesGrid from "./components/compressed-images-grid";
import DropZone from "./components/drop-zone";
import Footer from "./components/footer";
import Header from "./components/header";
import ImageQualitySlider from "./components/image-quality-slider";
import ImageResolutionSlider from "./components/image-resolution-slider";
import Intro from "./components/intro";
import LoadingSpinner from "./components/loading-spinner";
import RemoveMetadataToggle from "./components/remove-metadata-toggle";
import { ThemeProvider } from "./components/theme-provider";
import { Button } from "./components/ui/button";
import { Toaster } from "./components/ui/sonner";
import { useImageCompression } from "./hooks/useImageCompression";
import { useT } from "./lib/i18n";
import { CirclePlay } from "lucide-react";

function App() {
  const {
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
    hasPendingCompression,
    toggleAutoCompress,
    handleImageUpload,
    startCompression,
    onImageQualityChange,
    onResolutionChange,
    onStripMetadataChange,
    resetCompression,
  } = useImageCompression();
  const t = useT();

  const imageResultRef = useRef<HTMLDivElement>(null);

  // Add scroll effect when compressed images are available
  useEffect(() => {
    if (compressedImages.length > 0 && imageResultRef.current) {
      setTimeout(() => {
        imageResultRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
          inline: "nearest",
        });
      }, 300);
    }
  }, [compressedImages.length]);
  return (
    <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
      <div className="flex min-h-screen flex-col">
        <Header
          autoCompress={autoCompress}
          onToggleAutoCompress={toggleAutoCompress}
        />
        <main className="container mx-auto flex-1 px-4">
          <Intro />
          <ImageQualitySlider
            value={value}
            onImageQualityChange={onImageQualityChange}
          />
          <ImageResolutionSlider
            value={scale}
            onResolutionChange={onResolutionChange}
            sourceResolution={sourceResolution}
          />
          <RemoveMetadataToggle
            checked={stripMetadata}
            onStripMetadataChange={onStripMetadataChange}
          />
          {hasPendingCompression && (
            <div className="animate-fadeInFast bg-muted/40 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5">
              <span className="text-muted-foreground text-sm">
                {compressedImages.length > 0
                  ? t("manual.settingsChanged")
                  : filelist.length === 1
                    ? t("manual.readyOne")
                    : t("manual.ready", { count: filelist.length })}
              </span>
              <Button
                type="button"
                className="bg-orange-500 text-white hover:bg-orange-600 focus-visible:ring-orange-500/40"
                onClick={startCompression}
              >
                <CirclePlay aria-hidden="true" />
                {compressedImages.length > 0
                  ? t("manual.recompress")
                  : t("manual.compress")}
              </Button>
            </div>
          )}

          <div
            className="animate-fadeIn animate-delay-200"
            ref={imageResultRef}
          >
            <DropZone
              onFilesSelected={handleImageUpload}
              hasCompressedImages={compressedImages.length > 0}
            />
            <ActionButtons
              zipFile={zipFile}
              onReset={resetCompression}
              hasCompressedImages={compressedImages.length > 0}
              hasFileList={filelist.length > 0}
              hasPendingCompression={hasPendingCompression}
            />
            {loading ? (
              <div className="flex flex-col items-center justify-center py-8">
                <LoadingSpinner compressProgress={compressProgress} />
              </div>
            ) : (
              <CompressedImagesGrid
                compressedImages={compressedImages}
                pendingFileCount={hasPendingCompression ? filelist.length : 0}
              />
            )}
          </div>
          <Toaster />
        </main>
        <Footer />
      </div>
    </ThemeProvider>
  );
}

export default App;

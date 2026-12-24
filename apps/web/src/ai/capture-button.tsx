import { SparklesIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { useOpenCapture } from "@/layout/shell-context";

import { useAiStatus } from "./queries";
import { usePasteImage } from "./use-paste-image";

/**
 * The way into "Aufgaben aus Text oder Bild" on a page (K12, K13): in the header a secondary
 * button "Aus Text oder Bild" (V56), on a phone a plain button with its full name. On the same
 * page a pasted picture opens it too. Offered while the AI is on for the installation.
 */
export function CaptureButton({ variant }: { variant: "secondary" | "plain" }) {
  const { t } = useTranslation();
  const status = useAiStatus();
  const open = useOpenCapture();
  const offered = status.data !== undefined && status.data.blockedBy !== "OFF";
  usePasteImage((image) => {
    open({ image });
  }, offered);
  if (!offered) return null;
  return (
    <Button
      type="button"
      variant={variant}
      aria-haspopup="dialog"
      onClick={() => {
        open();
      }}
    >
      <SparklesIcon aria-hidden="true" />
      {/* Symbol and words, never the symbol alone (V56). */}
      {t(variant === "secondary" ? "capture.openShort" : "capture.open")}
    </Button>
  );
}

/** A pasted picture opens "Aufgaben aus Text oder Bild" on a page without the button (K13). */
export function CapturePaste() {
  const status = useAiStatus();
  const open = useOpenCapture();
  usePasteImage(
    (image) => {
      open({ image });
    },
    status.data !== undefined && status.data.blockedBy !== "OFF",
  );
  return null;
}

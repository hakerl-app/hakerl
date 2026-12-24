import { useEffect, useRef } from "react";

import { isTextField } from "@/lib/text-field";

/**
 * A picture pasted on the board or in the inbox while no field has the focus (K13): it opens
 * "Aufgaben aus Text oder Bild" with the picture. Nothing is sent before "Aufgaben erkennen".
 * A paste into a field, or while a window is open, stays where it is.
 */
export function usePasteImage(onImage: (image: File) => void, enabled: boolean): void {
  const latest = useRef(onImage);
  useEffect(() => {
    latest.current = onImage;
  });
  useEffect(() => {
    if (!enabled) return;
    const onPaste = (event: ClipboardEvent) => {
      if (isTextField(document.activeElement)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const image = [...(event.clipboardData?.files ?? [])].find((file) =>
        file.type.startsWith("image/"),
      );
      if (!image) return;
      event.preventDefault();
      latest.current(image);
    };
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("paste", onPaste);
    };
  }, [enabled]);
}

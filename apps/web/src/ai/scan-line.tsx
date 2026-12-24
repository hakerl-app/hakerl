import { type RefObject, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useEffects } from "@/effects/use-effects";
import { useSound } from "@/effects/use-sound";

/**
 * While the AI works on a task, a bright line runs once from top to bottom over the task
 * window, and the scan sound plays once (Phase 8c, "Menü KI"). It lies over the window and
 * takes no click. Without effects there is only the state "lädt" of the view.
 *
 * @param within an element inside the task window; the line covers the window around it
 */
export function ScanLine({ within }: { within: RefObject<HTMLElement | null> }) {
  const { motion } = useEffects();
  const play = useSound();
  const overlay = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  useLayoutEffect(() => {
    if (!played.current) {
      played.current = true;
      play("scan");
    }
    const node = overlay.current;
    const from = within.current;
    if (!node || !from) return;
    const box = (
      from.closest<HTMLElement>('[role="dialog"]') ?? from.closest("main")
    )?.getBoundingClientRect();
    if (!box) return;
    // Placed by hand, outside of React: the window does not render once more for it.
    node.style.top = `${String(box.top)}px`;
    node.style.left = `${String(box.left)}px`;
    node.style.width = `${String(box.width)}px`;
    node.style.height = `${String(box.height)}px`;
    node.style.setProperty("--scan-to", `${String(Math.round(box.height))}px`);
    node.dataset["placed"] = "";
  }, [play, within, motion]);
  if (!motion) return null;
  return createPortal(
    <div
      ref={overlay}
      aria-hidden="true"
      data-scan-line
      className="pointer-events-none fixed z-[55] hidden overflow-hidden data-placed:block"
    >
      <div className="scan-line h-25 w-full" />
    </div>,
    document.body,
  );
}

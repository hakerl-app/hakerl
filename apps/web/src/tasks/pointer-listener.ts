import type { MouseEvent, TouchEvent } from "react";

/**
 * One listener of dnd-kit by its name: the ones of the pointer, without the keyboard's. A
 * compact row (V54) is picked up by a long press on the row itself; the keys stay with what
 * is inside the row.
 */
export function pointerListener(
  listeners: Record<string, unknown> | undefined,
  name: "onMouseDown" | "onTouchStart",
): ((event: MouseEvent | TouchEvent) => void) | undefined {
  const listener = listeners?.[name];
  return typeof listener === "function"
    ? (event) => {
        (listener as (event: MouseEvent | TouchEvent) => void)(event);
      }
    : undefined;
}

import { type TouchEvent, useRef } from "react";

/** How far a finger goes to the left, at most this much up or down, to count as a swipe. */
const SWIPE = 56;
const SLANT = 32;

/** Touch handlers for a row: a swipe to the left opens its menu (V54). */
export function useSwipeLeft(onSwipe: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (event: TouchEvent) => {
      const touch = event.touches[0];
      start.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
    },
    onTouchEnd: (event: TouchEvent) => {
      const from = start.current;
      start.current = null;
      const touch = event.changedTouches[0];
      if (!from || !touch) return;
      const dx = touch.clientX - from.x;
      const dy = Math.abs(touch.clientY - from.y);
      if (dx <= -SWIPE && dy <= SLANT) onSwipe();
    },
  };
}

import { useCallback, useEffect, useRef } from "react";

import { useEffects } from "./use-effects";

/** The card in the hand leans at most this far, in degrees (J6). */
export const MAX_TILT = 6;

/** How far it leans per pixel of sideways movement, as in the prototype. */
const PER_PIXEL = 0.9;

/** After this long without movement it stands straight again. */
const SETTLE = 80;

/** The lean for a sideways movement of `dx` pixels: towards the movement, at most 6 degrees. */
export function tiltFor(dx: number): number {
  return Math.max(-MAX_TILT, Math.min(MAX_TILT, dx * PER_PIXEL));
}

/**
 * Lets the card in the hand lean in the direction it is pulled (J6, G2) and spring back when
 * it stops or is put down. Only the CSS property `rotate` changes, outside of React: the
 * card does not render once more for it. Without effects nothing leans.
 *
 * @param dragging whether the card is in the hand
 * @param x how far it is moved sideways, in pixels
 * @returns the ref to call with the card and the transition to add to its own
 */
export function useTilt(dragging: boolean, x: number) {
  const { motion } = useEffects();
  const node = useRef<HTMLElement | null>(null);
  const last = useRef<number | null>(null);
  useEffect(() => {
    const element = node.current;
    if (!element) return;
    if (!dragging || !motion) {
      last.current = null;
      element.style.rotate = "";
      return;
    }
    const before = last.current;
    last.current = x;
    if (before === null || before === x) return;
    element.style.rotate = `${tiltFor(x - before).toFixed(1)}deg`;
    const settle = window.setTimeout(() => {
      element.style.rotate = "0deg";
    }, SETTLE);
    return () => {
      window.clearTimeout(settle);
    };
  }, [dragging, motion, x]);
  const ref = useCallback((element: HTMLElement | null) => {
    node.current = element;
  }, []);
  return { ref, transition: motion ? "rotate var(--dur-move) var(--ease-spring)" : undefined };
}

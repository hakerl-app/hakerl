import { type RefObject, useEffect, useRef } from "react";

/**
 * Keeps the keyboard focus when one control replaces another: once `active` turns true the
 * focus moves to `whenActive`, once it turns false again to `whenInactive`. Nothing happens
 * on the first render.
 *
 * Example: a "Bearbeiten" button that turns into a text field and back.
 */
export function useFocusSwap(
  active: boolean,
  whenActive: RefObject<HTMLElement | null>,
  whenInactive: RefObject<HTMLElement | null>,
): void {
  const previous = useRef(active);
  useEffect(() => {
    if (previous.current === active) return;
    previous.current = active;
    (active ? whenActive : whenInactive).current?.focus();
  }, [active, whenActive, whenInactive]);
}

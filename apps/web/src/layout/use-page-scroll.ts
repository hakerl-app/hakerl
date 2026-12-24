import { type RefObject, use, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";

import { HistoryStepContext } from "./shell-context";

/** After this time a place that the page has not grown to yet is given up. */
const GIVE_UP_MS = 5000;
/** A place that is reached is held for this long after the page last changed its height. */
const SETTLE_MS = 500;
/** The keys that scroll a page. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/**
 * Where the page scrolls right now: on a phone the area above the bar at the lower edge, in
 * a wide window the window itself. The width of the window can change (a phone turned on its
 * side), so this is asked every time.
 */
const scrollsItself = (area: HTMLElement | null): area is HTMLElement =>
  area !== null && getComputedStyle(area).overflowY !== "visible";

const placeOf = (area: HTMLElement | null): number =>
  scrollsItself(area) ? area.scrollTop : window.scrollY;

function moveTo(area: HTMLElement | null, top: number): void {
  if (scrollsItself(area)) area.scrollTop = top;
  // Only when needed: a window that does not scroll is left alone.
  else if (window.scrollY !== top) window.scrollTo(0, top);
}

/**
 * The scroll position of the page shown (H1). A page one goes to starts at its top; going
 * back or forward returns to the place one had left. A new step of the history on the same
 * page (a task opened or closed over it, a filter) changes nothing: the page keeps its place,
 * also under the new step.
 *
 * A place is kept per step of the history. It is noted while one scrolls. When a page is
 * shown again, its place is held while the page settles: until its content has arrived and
 * it has grown that far, and while its header still changes height. The user scrolling,
 * touching or clicking ends that at once.
 *
 * `area` is the element that scrolls on a phone; in a wide window the window scrolls.
 */
export function usePageScroll(area: RefObject<HTMLElement | null>) {
  // The page shown; behind an open task that is the page behind.
  const { pathname } = useLocation();
  // The step of the history the address is at, also while a task is open.
  const step = use(HistoryStepContext);
  const places = useRef(new Map<string, number>());
  const shown = useRef({ step, pathname });
  // Ends the holding of a place while the page settles. With `keep`, where the page is at
  // that moment becomes its place; not when the holding ends because another page is shown.
  const waiting = useRef<((keep: boolean) => void) | null>(null);

  useEffect(() => {
    const element = area.current;
    const note = () => {
      // While a place is held, the page reports where it was cut off or shifted to, not
      // where the user went.
      if (waiting.current) return;
      places.current.set(shown.current.step, placeOf(element));
    };
    // What scrolls depends on the width of the window: both are listened to.
    element?.addEventListener("scroll", note, { passive: true });
    window.addEventListener("scroll", note, { passive: true });
    return () => {
      element?.removeEventListener("scroll", note);
      window.removeEventListener("scroll", note);
      waiting.current?.(false);
    };
  }, [area]);

  useLayoutEffect(() => {
    const before = shown.current;
    // From here on the place is noted under the new step, before anything moves.
    shown.current = { step, pathname };
    if (before.step === step) return;
    const element = area.current;
    if (before.pathname === pathname) {
      // The same page under a new step: it stays where it is and keeps that place.
      places.current.set(step, placeOf(element));
      return;
    }
    waiting.current?.(false);
    const top = places.current.get(step) ?? 0;
    moveTo(element, top);
    // The top needs no holding. Elsewhere the page may still move after this moment: its
    // content arrives and it grows, or the header changes its height with the new title and
    // the browser shifts the page to make up for it.
    if (top === 0 || !element || typeof ResizeObserver === "undefined") return;

    let quiet: number | undefined;
    const end = (keep: boolean) => {
      observer.disconnect();
      window.clearTimeout(quiet);
      window.clearTimeout(giveUp);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchmove", stop);
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("keydown", onKey);
      waiting.current = null;
      if (keep) places.current.set(shown.current.step, placeOf(element));
    };
    const stop = () => {
      end(true);
    };
    // The place is held until it is reached and the page has kept still for a moment.
    const settle = () => {
      window.clearTimeout(quiet);
      if (placeOf(element) === top) quiet = window.setTimeout(stop, SETTLE_MS);
    };
    const observer = new ResizeObserver(() => {
      moveTo(element, top);
      settle();
    });
    // The user takes over: scrolling, touching or clicking the page ends the holding. Other
    // keys do not (Escape closes a task over the page).
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) stop();
    };
    const giveUp = window.setTimeout(stop, GIVE_UP_MS);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchmove", stop, { passive: true });
    window.addEventListener("pointerdown", stop, { passive: true });
    window.addEventListener("keydown", onKey);
    waiting.current = end;
    // Header and content: what changes the height of the page.
    for (const part of element.children) observer.observe(part);
    settle();
  }, [step, pathname, area]);
}

import { useSyncExternalStore } from "react";

/** Narrow (phone) or a coarse pointer (a finger): rows keep their room for the title (V54). */
const COMPACT = "(width < 48rem), (pointer: coarse)";

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(COMPACT);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

/**
 * True where a row of a list has the check on the left and one symbol on the right (V54):
 * below 768 px, or with a coarse pointer. The other actions of the row are in its menu.
 */
export function useCompactRows(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === "function" && window.matchMedia(COMPACT).matches,
    () => false,
  );
}

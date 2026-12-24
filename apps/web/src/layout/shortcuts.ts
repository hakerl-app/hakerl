import { useEffect, useRef } from "react";

import { isTextField } from "@/lib/text-field";

/** What lies over the page while it is open: dialogs and sheets, menus, lists of choices. */
const OPEN_OVER_PAGE = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/**
 * The keys of the whole app (V51, G3): "/" and Ctrl+K (Cmd+K on a Mac) open the command
 * search, "N" opens "Neue Aufgabe". A key of one letter does nothing while something is typed,
 * or while a window, a menu or a list is open over the page: there the keys belong to what is
 * open. Ctrl+K works in a field and over a window too. The keys of one letter can be switched
 * off ("Kürzel mit einer Taste", W5, WCAG 2.1.4): a speech input or a slip of the hand then
 * starts nothing.
 */
export function useShortcuts(
  actions: { search: () => void; newTask: () => void },
  singleKeys = true,
) {
  const latest = useRef(actions);
  const single = useRef(singleKeys);
  useEffect(() => {
    latest.current = actions;
    single.current = singleKeys;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A control that took the key for itself keeps it (a select opens on a typed letter),
      // and a key that is held down counts once.
      if (event.defaultPrevented || event.repeat) return;
      const key = event.key.toLowerCase();
      if (key === "k" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
        if (document.querySelector("[data-command-palette]")) return;
        event.preventDefault();
        latest.current.search();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || !single.current) return;
      if (isTextField(event.target) || document.querySelector(OPEN_OVER_PAGE)) return;
      if (event.key === "/") {
        event.preventDefault();
        latest.current.search();
      } else if (key === "n") {
        event.preventDefault();
        latest.current.newTask();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}

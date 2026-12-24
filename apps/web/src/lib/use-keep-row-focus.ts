import { useEffect, useRef, useState } from "react";

import { giveFocus } from "./give-focus";

/** Where the focus stood: which row, which of its controls, and the place of the row. */
interface Held {
  taskId: string;
  control: number;
  index: number;
}

const ROW = "[data-task-row]";
const CONTROLS = "input, a, button";

/**
 * Keeps the keyboard focus in a list of tasks whose rows are built anew or leave it
 * (decisions, "Oberfläche: Auswahl und Fokus"): a task that is checked off can
 * move to another group, or leave a filtered list or a view altogether. After the rows
 * changed, and only when the focus fell to the page itself, it goes
 * - to the same control of the same task, where that stands now,
 * - else to the row that took its place,
 * - else to `fallback`.
 * Rows carry `data-task-row` with the id of their task.
 *
 * @param version changes whenever the rows may have changed
 * @returns the ref for the element around the rows. It is a function: the element may appear
 *   later than the list that uses the hook (a board that is still loading), and the hook
 *   follows it.
 */
export function useKeepRowFocus(version: unknown, fallback: () => HTMLElement | null | undefined) {
  const [within, setWithin] = useState<HTMLElement | null>(null);
  const held = useRef<Held | null>(null);
  const takeFallback = useRef(fallback);
  useEffect(() => {
    takeFallback.current = fallback;
  });

  // Remembers where the focus stands while it is in a row. Native listeners on the element
  // around the rows: that element is no control itself.
  useEffect(() => {
    if (!within) return;
    const onFocus = (event: FocusEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const row = target?.closest<HTMLElement>(ROW);
      if (!target || !row) {
        held.current = null;
        return;
      }
      const rows = [...within.querySelectorAll<HTMLElement>(ROW)];
      held.current = {
        taskId: row.dataset["taskRow"] ?? "",
        control: [...row.querySelectorAll<HTMLElement>(CONTROLS)].indexOf(target),
        index: rows.indexOf(row),
      };
    };
    const onBlur = (event: FocusEvent) => {
      // The user went on to something else while the row is still there: nothing to keep.
      if (event.target instanceof Node && event.target.isConnected && event.relatedTarget) {
        held.current = null;
      }
    };
    within.addEventListener("focusin", onFocus);
    within.addEventListener("focusout", onBlur);
    return () => {
      within.removeEventListener("focusin", onFocus);
      within.removeEventListener("focusout", onBlur);
    };
  }, [within]);

  useEffect(() => {
    const wanted = held.current;
    if (!wanted || !within) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const rows = [...within.querySelectorAll<HTMLElement>(ROW)];
    const row =
      rows.find((entry) => entry.dataset["taskRow"] === wanted.taskId) ??
      rows[Math.min(wanted.index, rows.length - 1)];
    const controls = row ? [...row.querySelectorAll<HTMLElement>(CONTROLS)] : [];
    const target = controls[wanted.control] ?? controls[0] ?? takeFallback.current();
    if (!target) return;
    giveFocus(target);
    if (document.activeElement !== target) held.current = null;
  }, [version, within]);

  return setWithin;
}

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ListChecksIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

import { type Selection, SelectionContext, useSelection } from "./selection-context";

// Choosing many tasks at once (G4): "Auswählen" puts a box in front of every row that the
// user may change; a click ticks one, Shift with a click ticks the rows between, Ctrl+A ticks
// every row on the page. The bar at the bottom then changes them together.

/** The rows that can be ticked, in the order they stand on the page. */
function rowsOnPage(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-selectable-task]")].flatMap(
    (element) => element.getAttribute("data-selectable-task") ?? [],
  );
}

export function SelectionProvider({
  children,
  resetOn,
}: {
  children: ReactNode;
  /** When this changes (the look of a project), choosing ends. */
  resetOn?: string;
}) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // The row clicked last: a range runs from there.
  const anchor = useRef<string | null>(null);

  const stop = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
    anchor.current = null;
  }, []);
  const toggle = useCallback((id: string, range: boolean) => {
    // Read before the state changes: the update below runs later.
    const from = anchor.current;
    const rows = rowsOnPage();
    anchor.current = id;
    setSelected((current) => {
      const next = new Set(current);
      const on = !current.has(id);
      const start = from === null ? -1 : rows.indexOf(from);
      const end = rows.indexOf(id);
      if (range && start >= 0 && end >= 0) {
        const [low, high] = start < end ? [start, end] : [end, start];
        for (const row of rows.slice(low, high + 1)) {
          if (on) next.add(row);
          else next.delete(row);
        }
      } else if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }, []);
  // Another look of the project: choosing ends (adjusted while rendering, not in an effect).
  const [shownFor, setShownFor] = useState(resetOn);
  if (resetOn !== shownFor) {
    setShownFor(resetOn);
    setSelecting(false);
    setSelected(new Set());
  }
  const keep = useCallback((ids: readonly string[]) => {
    setSelected((current) => new Set([...current].filter((id) => ids.includes(id))));
  }, []);

  // Ctrl+A (Cmd+A on a Mac) ticks every row on the page while choosing, outside of fields.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "a" || !(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input:not([type=checkbox]), textarea, [contenteditable=true]")) return;
      event.preventDefault();
      setSelected(new Set(rowsOnPage()));
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [selecting]);

  const value: Selection = {
    selecting,
    selected,
    start: () => {
      setSelecting(true);
    },
    stop,
    toggle,
    keep,
  };
  return <SelectionContext value={value}>{children}</SelectionContext>;
}

/**
 * The box in front of a row while choosing (the box of forms). The area to hit is 44 px; a
 * click with Shift ticks every row from the one clicked last.
 */
export function SelectBox({ id, title }: { id: string; title: string }) {
  const { t } = useTranslation();
  const selection = useSelection();
  if (!selection?.selecting) return null;
  return (
    <label
      data-selectable-task={id}
      className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-well"
    >
      <Checkbox
        aria-label={t("selection.select", { title })}
        checked={selection.selected.has(id)}
        // The click carries the Shift key; the change follows from it.
        onChange={() => undefined}
        onClick={(event) => {
          selection.toggle(id, event.shiftKey);
        }}
      />
    </label>
  );
}

/**
 * "Auswählen" (G4): starts choosing tasks on the page; while choosing it is gone, and "Fertig"
 * in the bar ends it. In a wide window it stands in the header, on a phone above the rows.
 */
export function SelectToggle({ variant }: { variant: "secondary" | "plain" }) {
  const { t } = useTranslation();
  const selection = useSelection();
  if (!selection || selection.selecting) return null;
  return (
    <Button type="button" variant={variant} onClick={selection.start}>
      <ListChecksIcon aria-hidden="true" />
      {t("selection.start")}
    </Button>
  );
}

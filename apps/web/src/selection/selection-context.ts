import { createContext, use } from "react";

export interface Selection {
  readonly selecting: boolean;
  readonly selected: ReadonlySet<string>;
  start: () => void;
  /** Ends choosing; nothing stays ticked. */
  stop: () => void;
  /** Ticks or unticks a row; with `range`, every row between the last one and this one. */
  toggle: (id: string, range: boolean) => void;
  /** Leaves only these ticked, e.g. after tasks left the page. */
  keep: (ids: readonly string[]) => void;
}

export const SelectionContext = createContext<Selection | null>(null);

/** The choice of the page, or null where tasks cannot be chosen (the board). */
export function useSelection(): Selection | null {
  return use(SelectionContext);
}

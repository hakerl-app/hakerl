import { PROJECT_VIEWS, type ProjectView } from "@hakerl/shared";
import {
  CalendarDaysIcon,
  ListIcon,
  type LucideIcon,
  SquareKanbanIcon,
  Table2Icon,
} from "lucide-react";

// The looks of the tasks of a project (C1, C2, C6, C7), all on the data of the board. The look
// stands in the address of the page as "ansicht", in German like the other parameters.

export { PROJECT_VIEWS, type ProjectView } from "@hakerl/shared";

const PARAM = "ansicht";
const VALUES: Record<ProjectView, string> = {
  board: "board",
  list: "liste",
  table: "tabelle",
  calendar: "kalender",
};

/** Each look with its symbol and the key of its name, in the order of the switch. */
export const VIEW_OPTIONS = [
  { value: "board", icon: SquareKanbanIcon, label: "board.viewBoard" },
  { value: "list", icon: ListIcon, label: "board.viewList" },
  { value: "table", icon: Table2Icon, label: "board.viewTable" },
  { value: "calendar", icon: CalendarDaysIcon, label: "board.viewCalendar" },
] as const satisfies readonly { value: ProjectView; icon: LucideIcon; label: string }[];

/**
 * The look the address asks for. Without a choice a project with several columns opens as a
 * board, one with a single column as a list. A list has the list only.
 */
export function readView(
  params: URLSearchParams,
  project: { hasBoard: boolean; severalColumns: boolean },
): ProjectView {
  if (!project.hasBoard) return "list";
  const asked = params.get(PARAM);
  const view = PROJECT_VIEWS.find((entry) => VALUES[entry] === asked);
  return view ?? (project.severalColumns ? "board" : "list");
}

/** The address with this look. */
export function withView(params: URLSearchParams, view: ProjectView): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set(PARAM, VALUES[view]);
  return next;
}

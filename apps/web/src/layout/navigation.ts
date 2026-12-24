import {
  CalendarIcon,
  ClipboardListIcon,
  Grid2x2Icon,
  type LucideIcon,
  StarIcon,
  SunIcon,
  UserIcon,
} from "lucide-react";

/** The fixed views of the sidebar (design guide), in display order. */
export const VIEWS = [
  { id: "myDay", path: "/my-day", icon: SunIcon },
  { id: "inbox", path: "/inbox", icon: ClipboardListIcon },
  { id: "planned", path: "/planned", icon: CalendarIcon },
  { id: "important", path: "/important", icon: StarIcon },
  { id: "assigned", path: "/assigned", icon: UserIcon },
  // The Eisenhower matrix (B10): no number of its own in the sidebar.
  { id: "matrix", path: "/matrix", icon: Grid2x2Icon },
] as const satisfies readonly { id: string; path: string; icon: LucideIcon }[];

/** The pages of "Auswertung" (A19, C17, C18), in display order. */
export const REPORTS = [
  { id: "time", path: "/reports/time" },
  { id: "customers", path: "/reports/customers" },
  { id: "workload", path: "/reports/workload" },
  { id: "week", path: "/reports/week" },
] as const satisfies readonly {
  id: string;
  path: string;
}[];

export type ViewId = (typeof VIEWS)[number]["id"];

/** Start page of the app. */
export const HOME_PATH = "/my-day";

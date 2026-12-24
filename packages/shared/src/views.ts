import type { ProjectColor, ProjectRole } from "./projects.js";
import type { TaskSummary } from "./tasks.js";

/**
 * The fixed views (B2, spec 4.3): queries over all projects the user can see.
 * - today: open tasks due today, on the user's own calendar
 * - planned: every open task with a due date, earliest first
 * - important: open tasks with the star
 * - assigned: open tasks the user is responsible for
 * - overdue: open tasks past their due date
 */
export const VIEW_IDS = ["today", "planned", "important", "assigned", "overdue"] as const;
export type ViewId = (typeof VIEW_IDS)[number];

export function isViewId(value: string): value is ViewId {
  return (VIEW_IDS as readonly string[]).includes(value);
}

/** A task as a view shows it: with the project it comes from and what the user may do there. */
export interface ViewTask extends TaskSummary {
  readonly projectName: string;
  /** The colour of that project (C15), shown as a dot before its name; null for none. */
  readonly projectColor?: ProjectColor | null;
  /** The requesting user's role in the project of the task. */
  readonly role: ProjectRole;
}

/** Number of tasks in each view, for the counters next to the views. */
export type ViewCounts = Readonly<Record<ViewId, number>>;

/**
 * What the sidebar counts: the views, the open tasks in the user's inbox (B3) and the open
 * tasks on today's "Mein Tag" (B1).
 */
export type SidebarCounts = ViewCounts & { readonly inbox: number; readonly myDay: number };

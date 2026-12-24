import { addDays, dateInZone, planDay, planState, type ViewTask } from "@hakerl/shared";

/** So far ahead a task counts as one of the next dates. */
const SOON_DAYS = 30;
export const GROUPS = ["overdue", "soon", "later", "none"] as const;
export type Group = (typeof GROUPS)[number];

/** Which part of the page an open task stands in, by its due date. */
export function groupOf(task: ViewTask, now: Date, timeZone: string): Group {
  const day = planDay(task, timeZone);
  if (!day) return "none";
  if (planState(task, now, timeZone) === "overdue") return "overdue";
  return day <= addDays(dateInZone(now, timeZone), SOON_DAYS) ? "soon" : "later";
}

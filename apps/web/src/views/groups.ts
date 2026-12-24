import { addDays, dateInZone, planDay, planState, type ViewTask } from "@hakerl/shared";

/** A stretch of the planned view: the tasks of one day, or everything overdue. */
export interface DayGroup {
  /** "overdue", or the calendar day "YYYY-MM-DD". */
  readonly key: string;
  readonly kind: "overdue" | "today" | "tomorrow" | "day";
  readonly tasks: readonly ViewTask[];
}

/**
 * Groups planned tasks by date (spec 4.3 "Geplant: alles mit Datum, nach Datum
 * gruppiert"): first everything overdue, then day by day in the user's own calendar. The
 * order inside a group is the order of the list given.
 */
export function groupByDay(tasks: readonly ViewTask[], now: Date, timeZone: string): DayGroup[] {
  const today = dateInZone(now, timeZone);
  const tomorrow = addDays(today, 1);
  const overdue: ViewTask[] = [];
  const days = new Map<string, ViewTask[]>();
  for (const task of tasks) {
    const day = planDay(task, timeZone);
    if (!day) continue;
    if (planState(task, now, timeZone) === "overdue") overdue.push(task);
    else days.set(day, [...(days.get(day) ?? []), task]);
  }
  const groups: DayGroup[] = overdue.length
    ? [{ key: "overdue", kind: "overdue", tasks: overdue }]
    : [];
  for (const key of [...days.keys()].sort()) {
    groups.push({
      key,
      kind: key === today ? "today" : key === tomorrow ? "tomorrow" : "day",
      tasks: days.get(key) ?? [],
    });
  }
  return groups;
}

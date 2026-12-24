import {
  addDays,
  planDay,
  formatDay,
  mondayOf,
  parseDay,
  shiftMonth,
  type TaskSummary,
  timeInZone,
} from "@hakerl/shared";

export { mondayOf };

// The calendar of a project (C7): which days it shows, which tasks stand on a day, and which
// part of the calendar the address asks for. Everything works on the tasks of the board and
// on the day of a task on the clocks of the person who looks (planDay).

/**
 * The part of the calendar that is shown: a month, the week that starts on a Monday, or the
 * timeline of a month (C12).
 */
export type CalendarPeriod =
  | { readonly kind: "month"; readonly year: number; readonly month: number }
  | { readonly kind: "week"; readonly monday: string }
  | { readonly kind: "timeline"; readonly year: number; readonly month: number };

/**
 * The weeks that show a month, Monday to Sunday: four to six, as many as the month touches.
 * Days of the month before and after fill the first and the last week.
 */
export function monthWeeks(year: number, month: number): string[][] {
  const first = formatDay(year, month, 1);
  const next = shiftMonth(first, 1);
  const last = addDays(formatDay(next.year, next.month, 1), -1);
  const weeks: string[][] = [];
  for (let monday = mondayOf(first); monday <= last; monday = addDays(monday, 7)) {
    weeks.push(weekDays(monday));
  }
  return weeks;
}

/** The seven days of the week from this Monday. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** The days the period shows, first to last. */
export function daysOf(period: CalendarPeriod): string[] {
  if (period.kind === "week") return weekDays(period.monday);
  if (period.kind === "timeline") return monthDays(period.year, period.month);
  return monthWeeks(period.year, period.month).flat();
}

/** The days of a month, first to last, without the days of other months. */
export function monthDays(year: number, month: number): string[] {
  const first = formatDay(year, month, 1);
  const next = shiftMonth(first, 1);
  const last = addDays(formatDay(next.year, next.month, 1), -1);
  const days: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The time of a task on the clocks of the person who looks, or null for a whole day. */
export function timeOf(task: TaskSummary, timeZone: string): string | null {
  return task.dueAt ? timeInZone(new Date(task.dueAt), timeZone) : null;
}

/**
 * The tasks of each day. On a day the tasks with a time come first, by their time; then
 * those for the whole day, in the order they were given (the board's).
 */
export function tasksByDay(
  tasks: readonly TaskSummary[],
  timeZone: string,
): Map<string, TaskSummary[]> {
  const days = new Map<string, TaskSummary[]>();
  for (const task of tasks) {
    const day = planDay(task, timeZone);
    if (day === null) continue;
    const list = days.get(day) ?? [];
    list.push(task);
    days.set(day, list);
  }
  for (const list of days.values()) {
    const order = new Map(list.map((task, index) => [task.id, index]));
    list.sort((a, b) => {
      const at = timeOf(a, timeZone);
      const bt = timeOf(b, timeZone);
      if (at !== null && bt !== null && at !== bt) return at < bt ? -1 : 1;
      if ((at === null) !== (bt === null)) return at === null ? 1 : -1;
      return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    });
  }
  return days;
}

/** The tasks without a due date and without a hard deadline (A20), in the order given. */
export function withoutDue(tasks: readonly TaskSummary[]): TaskSummary[] {
  return tasks.filter((task) => task.dueDate === null && task.dueAt === null && !task.deadline);
}

const MONTH_PARAM = "monat";
const WEEK_PARAM = "woche";
const TIMELINE_PARAM = "zeitleiste";
const MONTH = /^(\d{4})-(\d{2})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The period the address asks for: "woche=2030-01-14" for a week (any day of it), else
 * "monat=2030-01", else the month of today.
 */
export function readPeriod(params: URLSearchParams, today: string): CalendarPeriod {
  const timeline = MONTH.exec(params.get(TIMELINE_PARAM) ?? "");
  if (timeline && Number(timeline[2]) >= 1 && Number(timeline[2]) <= 12) {
    return { kind: "timeline", year: Number(timeline[1]), month: Number(timeline[2]) };
  }
  const week = params.get(WEEK_PARAM);
  if (week && DAY.test(week) && !Number.isNaN(Date.parse(`${week}T00:00:00Z`))) {
    return { kind: "week", monday: mondayOf(week) };
  }
  const month = MONTH.exec(params.get(MONTH_PARAM) ?? "");
  if (month) {
    const number = Number(month[2]);
    if (number >= 1 && number <= 12) {
      return { kind: "month", year: Number(month[1]), month: number };
    }
  }
  const { year, month: current } = parseDay(today);
  return { kind: "month", year, month: current };
}

/** The address with this period; the other parameters stay. */
export function withPeriod(params: URLSearchParams, period: CalendarPeriod): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(MONTH_PARAM);
  next.delete(WEEK_PARAM);
  next.delete(TIMELINE_PARAM);
  if (period.kind === "week") next.set(WEEK_PARAM, period.monday);
  else {
    next.set(
      period.kind === "timeline" ? TIMELINE_PARAM : MONTH_PARAM,
      `${String(period.year)}-${String(period.month).padStart(2, "0")}`,
    );
  }
  return next;
}

/** One step back or forth: a month in the month, a week in the week. */
export function shiftPeriod(period: CalendarPeriod, steps: number): CalendarPeriod {
  if (period.kind === "week") return { kind: "week", monday: addDays(period.monday, 7 * steps) };
  const next = shiftMonth(formatDay(period.year, period.month, 1), steps);
  return { kind: period.kind, year: next.year, month: next.month };
}

/** The period of the same kind that holds today. */
export function periodOfToday(kind: CalendarPeriod["kind"], today: string): CalendarPeriod {
  if (kind === "week") return { kind: "week", monday: mondayOf(today) };
  const { year, month } = parseDay(today);
  return { kind, year, month };
}

/**
 * The same place in the other kind: from a month to its first week (or the week of today, if
 * today is in that month), from a week to the month of its Thursday.
 */
export function switchKind(
  period: CalendarPeriod,
  kind: CalendarPeriod["kind"],
  today: string,
): CalendarPeriod {
  if (period.kind === kind) return period;
  if (period.kind === "week") {
    const { year, month } = parseDay(addDays(period.monday, 3));
    return kind === "timeline" ? { kind, year, month } : { kind: "month", year, month };
  }
  // Month and timeline show the same month.
  if (kind !== "week") return { kind, year: period.year, month: period.month };
  const { year, month } = parseDay(today);
  if (year === period.year && month === period.month) return periodOfToday("week", today);
  return { kind: "week", monday: mondayOf(formatDay(period.year, period.month, 1)) };
}

/** Whether a day lies in the period (for a month: in the month itself, not the filling days). */
export function inPeriod(period: CalendarPeriod, day: string): boolean {
  if (period.kind === "week") return day >= period.monday && day <= addDays(period.monday, 6);
  const { year, month } = parseDay(day);
  return year === period.year && month === period.month;
}

import {
  type ColumnInfo,
  daysBetween,
  type Dependency,
  planDay,
  type TaskSummary,
} from "@hakerl/shared";

// The timeline of a project (C12): one row per task with a due date, a bar from its start to
// its due date (a milestone is a point), and lines from predecessors to successors (A14).
// Everything is counted in days on the clocks of the person who looks, like the calendar.

/** Width of one day in pixels, and the heights of a row and of a group's head. */
export const DAY_WIDTH = 24;
export const ROW_HEIGHT = 44;
export const GROUP_HEIGHT = 36;

/** Where the bar of a task stands in the days shown, or why it does not. */
export interface TimelineBar {
  readonly task: TaskSummary;
  /** First and last day of the task ("YYYY-MM-DD"); the same day for a milestone. */
  readonly start: string;
  readonly end: string;
  /** Index of its first and last day among the days shown, clipped to them. */
  readonly from: number;
  readonly to: number;
  /** The task begins before the first day shown, or ends after the last one. */
  readonly before: boolean;
  readonly after: boolean;
  /** The task lies wholly outside the days shown: no bar, only a hint at the edge. */
  readonly outside: "earlier" | "later" | null;
}

/** The bar of a task with a due date; null without one. A start after the due counts as none. */
export function barOf(
  task: TaskSummary,
  days: readonly string[],
  timeZone: string,
): TimelineBar | null {
  const end = planDay(task, timeZone);
  const first = days[0];
  const last = days.at(-1);
  if (end === null || first === undefined || last === undefined) return null;
  const own = task.milestone ? null : (task.startDate ?? null);
  const start = own !== null && own <= end ? own : end;
  const index = (day: string) => Math.round(daysBetween(first, day));
  return {
    task,
    start,
    end,
    from: Math.max(0, index(start)),
    to: Math.min(days.length - 1, index(end)),
    before: start < first,
    after: end > last,
    outside: end < first ? "earlier" : start > last ? "later" : null,
  };
}

/** The rows of the timeline: the columns of the board, each with its dated tasks in order. */
export function timelineGroups(
  tasks: readonly TaskSummary[],
  columns: readonly ColumnInfo[],
  days: readonly string[],
  timeZone: string,
): { column: ColumnInfo; bars: TimelineBar[] }[] {
  return columns
    .map((column) => ({
      column,
      bars: tasks
        .filter((task) => task.columnId === column.id)
        .map((task) => barOf(task, days, timeZone))
        .filter((bar) => bar !== null),
    }))
    .filter((group) => group.bars.length > 0);
}

/** A line from the end of a predecessor to the start of its successor, in pixels. */
export interface TimelineLine {
  readonly fromId: string;
  readonly toId: string;
  /** The path of the line: out to the right, down or up, and in from the left. */
  readonly path: string;
  /** The successor begins before its predecessor ends: drawn dashed and said in words. */
  readonly early: boolean;
}

/** Whether a successor begins on or before the day its predecessor ends. */
export function startsEarly(predecessor: TimelineBar, successor: TimelineBar): boolean {
  return successor.start <= predecessor.end;
}

/**
 * The lines between the rows (A14). Both tasks need a row; a line runs from the right end of
 * the predecessor's bar to the left end of the successor's, at the middle of their rows.
 * `top` gives the top of a task's row in pixels.
 */
export function timelineLines(
  dependencies: readonly Dependency[],
  bars: ReadonlyMap<string, TimelineBar>,
  top: ReadonlyMap<string, number>,
): TimelineLine[] {
  return dependencies.flatMap(({ fromId, toId }) => {
    const before = bars.get(fromId);
    const after = bars.get(toId);
    const y1 = top.get(fromId);
    const y2 = top.get(toId);
    if (!before || !after || y1 === undefined || y2 === undefined) return [];
    const x1 = (before.to + 1) * DAY_WIDTH - 2;
    const x2 = after.from * DAY_WIDTH + 2;
    const middle1 = y1 + ROW_HEIGHT / 2;
    const middle2 = y2 + ROW_HEIGHT / 2;
    // Out to the right by a little, then down to the row of the successor, then into its
    // start. When the successor starts further left, the line turns back below the row.
    const out = x1 + 8;
    const path =
      x2 >= out + 8
        ? `M ${String(x1)} ${String(middle1)} H ${String(out)} V ${String(middle2)} H ${String(x2)}`
        : `M ${String(x1)} ${String(middle1)} H ${String(out)} V ${String(middle2 - ROW_HEIGHT / 2)} H ${String(x2 - 8)} V ${String(middle2)} H ${String(x2)}`;
    return [{ fromId, toId, path, early: startsEarly(before, after) }];
  });
}

/** What part of a bar is dragged: the whole bar, its left end (start) or its right end (due). */
export type DragPart = "move" | "start" | "end";

/**
 * The days of a task after a bar was dragged by `days` (C12). The middle moves start and due
 * date alike; the left end changes only the start, the right end only the due date, never past
 * the other end. A milestone only moves. Returns null when nothing changes; `start` is left
 * out when it stays.
 */
export function daysAfterDrag(
  bar: Pick<TimelineBar, "start" | "end">,
  hasStart: boolean,
  milestone: boolean,
  part: DragPart,
  days: number,
): { end: string; start?: string } | null {
  if (days === 0) return null;
  const shift = (day: string) => {
    const date = new Date(`${day}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  if (part === "move" || milestone) {
    return hasStart && !milestone
      ? { end: shift(bar.end), start: shift(bar.start) }
      : { end: shift(bar.end) };
  }
  if (part === "start") {
    const start = shift(bar.start);
    const kept = start > bar.end ? bar.end : start;
    if (kept === bar.start) return null;
    return { end: bar.end, start: kept };
  }
  const end = shift(bar.end);
  const kept = end < bar.start ? bar.start : end;
  if (kept === bar.end) return null;
  // A task without a start of its own keeps its left end: the old day becomes the start.
  return !hasStart && kept > bar.start ? { end: kept, start: bar.start } : { end: kept };
}

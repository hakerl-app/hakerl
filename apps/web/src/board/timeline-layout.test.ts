import type { TaskSummary } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { monthDays } from "./calendar-grid";
import {
  barOf,
  daysAfterDrag,
  DAY_WIDTH,
  ROW_HEIGHT,
  timelineGroups,
  timelineLines,
  type TimelineBar,
} from "./timeline-layout";

// The timeline (C12): bars from start to due date in the days of a month, rows by column, and
// lines from predecessors to successors (A14).

const VIENNA = "Europe/Vienna";
const JANUARY = monthDays(2030, 1);
const task = (id: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id,
  projectId: "p",
  columnId: "open",
  title: id,
  done: false,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
  ...extra,
});

describe("a bar of the timeline (C12)", () => {
  it("runs from the start to the due date, or is one day without a start", () => {
    expect(
      barOf(task("a", { startDate: "2030-01-06", dueDate: "2030-01-10" }), JANUARY, VIENNA),
    ).toMatchObject({
      start: "2030-01-06",
      end: "2030-01-10",
      from: 5,
      to: 9,
      before: false,
      after: false,
      outside: null,
    });
    expect(barOf(task("b", { dueDate: "2030-01-10" }), JANUARY, VIENNA)).toMatchObject({
      from: 9,
      to: 9,
    });
    // Without a due date there is no bar.
    expect(barOf(task("c", { startDate: "2030-01-06" }), JANUARY, VIENNA)).toBeNull();
  });

  it("is a point for a milestone, whatever start it had", () => {
    expect(
      barOf(
        task("m", { milestone: true, startDate: "2030-01-02", dueDate: "2030-01-20" }),
        JANUARY,
        VIENNA,
      ),
    ).toMatchObject({ start: "2030-01-20", end: "2030-01-20", from: 19, to: 19 });
  });

  it("is cut at the edges of the month, and lies outside when it is wholly before or after", () => {
    expect(
      barOf(task("a", { startDate: "2029-12-20", dueDate: "2030-02-03" }), JANUARY, VIENNA),
    ).toMatchObject({ from: 0, to: 30, before: true, after: true, outside: null });
    expect(barOf(task("b", { dueDate: "2029-12-31" }), JANUARY, VIENNA)?.outside).toBe("earlier");
    expect(
      barOf(task("c", { startDate: "2030-02-01", dueDate: "2030-02-05" }), JANUARY, VIENNA)
        ?.outside,
    ).toBe("later");
  });

  it("takes the day of a due time on the clocks of who looks", () => {
    // 31 January, 23:30 in UTC is already 1 February in Vienna.
    const late = task("t", { dueDate: "2030-01-31", dueAt: "2030-01-31T23:30:00.000Z" });
    expect(barOf(late, JANUARY, VIENNA)?.outside).toBe("later");
    expect(barOf(late, JANUARY, "UTC")?.to).toBe(30);
  });
});

describe("the rows and lines of the timeline (C12, A14)", () => {
  it("groups the dated tasks by the columns of the board, in their order", () => {
    const groups = timelineGroups(
      [
        task("a", { dueDate: "2030-01-05", columnId: "done" }),
        task("b", { dueDate: "2030-01-06" }),
        task("c"),
        task("d", { dueDate: "2030-01-07" }),
      ],
      [
        { id: "open", name: "Offen", position: 0, done: false },
        { id: "doing", name: "In Arbeit", position: 1, done: false },
        { id: "done", name: "Erledigt", position: 2, done: true },
      ],
      JANUARY,
      VIENNA,
    );
    expect(
      groups.map((group) => [group.column.name, group.bars.map((bar) => bar.task.id)]),
    ).toEqual([
      ["Offen", ["b", "d"]],
      ["Erledigt", ["a"]],
    ]);
  });

  it("draws a line from the end of a predecessor to the start of its successor", () => {
    const before = barOf(
      task("a", { startDate: "2030-01-01", dueDate: "2030-01-03" }),
      JANUARY,
      VIENNA,
    );
    const after = barOf(
      task("b", { startDate: "2030-01-06", dueDate: "2030-01-09" }),
      JANUARY,
      VIENNA,
    );
    const soon = barOf(
      task("c", { startDate: "2030-01-02", dueDate: "2030-01-09" }),
      JANUARY,
      VIENNA,
    );
    if (!before || !after || !soon) throw new Error("no bars");
    const bars = new Map<string, TimelineBar>([
      ["a", before],
      ["b", after],
      ["c", soon],
    ]);
    const top = new Map([
      ["a", 0],
      ["b", ROW_HEIGHT],
      ["c", 2 * ROW_HEIGHT],
    ]);
    const [line, early, missing] = timelineLines(
      [
        { fromId: "a", toId: "b" },
        { fromId: "a", toId: "c" },
        { fromId: "a", toId: "x" },
      ],
      bars,
      top,
    );
    expect(line).toMatchObject({ fromId: "a", toId: "b", early: false });
    expect(line?.path).toBe(
      `M ${String(3 * DAY_WIDTH - 2)} 22 H ${String(3 * DAY_WIDTH + 6)} V 66 H ${String(5 * DAY_WIDTH + 2)}`,
    );
    // The successor starts before its predecessor ends: the line is marked.
    expect(early).toMatchObject({ toId: "c", early: true });
    // A task without a row has no line.
    expect(missing).toBeUndefined();
  });
});

describe("dragging a bar of the timeline (C12)", () => {
  const bar = { start: "2030-01-06", end: "2030-01-10" };

  it("moves start and due date alike by the middle", () => {
    expect(daysAfterDrag(bar, true, false, "move", 3)).toEqual({
      start: "2030-01-09",
      end: "2030-01-13",
    });
    // Without a start of its own only the due date moves.
    expect(
      daysAfterDrag({ start: "2030-01-10", end: "2030-01-10" }, false, false, "move", -2),
    ).toEqual({
      end: "2030-01-08",
    });
    expect(daysAfterDrag(bar, true, false, "move", 0)).toBeNull();
  });

  it("changes only the start by the left end, never past the due date", () => {
    expect(daysAfterDrag(bar, true, false, "start", -3)).toEqual({
      start: "2030-01-03",
      end: "2030-01-10",
    });
    expect(daysAfterDrag(bar, true, false, "start", 9)).toEqual({
      start: "2030-01-10",
      end: "2030-01-10",
    });
    // A task without a start gets one by its left end.
    expect(
      daysAfterDrag({ start: "2030-01-10", end: "2030-01-10" }, false, false, "start", -4),
    ).toEqual({
      start: "2030-01-06",
      end: "2030-01-10",
    });
  });

  it("changes only the due date by the right end, never before the start", () => {
    expect(daysAfterDrag(bar, true, false, "end", 2)).toEqual({ end: "2030-01-12" });
    expect(daysAfterDrag(bar, true, false, "end", -9)).toEqual({ end: "2030-01-06" });
    expect(
      daysAfterDrag({ start: "2030-01-10", end: "2030-01-10" }, false, false, "end", -1),
    ).toBeNull();
  });

  it("lets a bar without a start grow by its right end: the old day becomes the start", () => {
    expect(
      daysAfterDrag({ start: "2030-01-10", end: "2030-01-10" }, false, false, "end", 2),
    ).toEqual({ end: "2030-01-12", start: "2030-01-10" });
  });

  it("only moves a milestone", () => {
    const point = { start: "2030-01-24", end: "2030-01-24" };
    expect(daysAfterDrag(point, false, true, "start", -3)).toEqual({ end: "2030-01-21" });
  });
});

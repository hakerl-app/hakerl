import type { TaskSummary } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import {
  daysOf,
  inPeriod,
  monthWeeks,
  periodOfToday,
  readPeriod,
  shiftPeriod,
  switchKind,
  tasksByDay,
  withoutDue,
  withPeriod,
} from "./calendar-grid";

// The calendar of a project (C7): the days of a month and a week, the tasks of a day on the
// clocks of who looks, and the period in the address.

const task = (title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: title,
  projectId: "p",
  columnId: "c",
  title,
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

describe("the days of a month (C7)", () => {
  it("shows whole weeks from Monday, as many as the month touches", () => {
    // January 2030 starts on a Tuesday and ends on a Thursday: five weeks.
    const january = monthWeeks(2030, 1);
    expect(january).toHaveLength(5);
    expect(january[0]?.[0]).toBe("2029-12-31");
    expect(january.at(-1)?.at(-1)).toBe("2030-02-03");
    // March 2026 starts on a Sunday and has 31 days: six weeks.
    expect(monthWeeks(2026, 3)).toHaveLength(6);
    // February 2027 starts on a Monday and has 28 days: four weeks.
    const february = monthWeeks(2027, 2);
    expect(february).toHaveLength(4);
    expect(february[0]?.[0]).toBe("2027-02-01");
    expect(february.at(-1)?.at(-1)).toBe("2027-02-28");
    // A leap year: 29 February 2028 is there.
    expect(monthWeeks(2028, 2).flat()).toContain("2028-02-29");
    for (const week of monthWeeks(2030, 1)) expect(week).toHaveLength(7);
  });

  it("shows a week from its Monday, and knows which days belong to the period", () => {
    expect(daysOf({ kind: "week", monday: "2030-01-14" })).toEqual([
      "2030-01-14",
      "2030-01-15",
      "2030-01-16",
      "2030-01-17",
      "2030-01-18",
      "2030-01-19",
      "2030-01-20",
    ]);
    expect(inPeriod({ kind: "month", year: 2030, month: 1 }, "2029-12-31")).toBe(false);
    expect(inPeriod({ kind: "month", year: 2030, month: 1 }, "2030-01-31")).toBe(true);
    expect(inPeriod({ kind: "week", monday: "2030-01-14" }, "2030-01-20")).toBe(true);
    expect(inPeriod({ kind: "week", monday: "2030-01-14" }, "2030-01-21")).toBe(false);
  });
});

describe("the tasks of a day (C7)", () => {
  it("puts a task on its day on the clocks of who looks, with a time first", () => {
    const tasks = [
      task("Ganzer Tag", { dueDate: "2030-01-15" }),
      task("Spät", { dueDate: "2030-01-15", dueAt: "2030-01-15T16:00:00.000Z" }),
      task("Früh", { dueDate: "2030-01-15", dueAt: "2030-01-15T07:30:00.000Z" }),
      // 23:30 UTC on the 14th is 00:30 on the 15th in Vienna, still the 14th in New York.
      task("Mitternacht", { dueDate: "2030-01-15", dueAt: "2030-01-14T23:30:00.000Z" }),
      task("Ohne"),
    ];
    const vienna = tasksByDay(tasks, "Europe/Vienna");
    expect(vienna.get("2030-01-15")?.map((entry) => entry.title)).toEqual([
      "Mitternacht",
      "Früh",
      "Spät",
      "Ganzer Tag",
    ]);
    const newYork = tasksByDay(tasks, "America/New_York");
    expect(newYork.get("2030-01-14")?.map((entry) => entry.title)).toEqual(["Mitternacht"]);
    expect(withoutDue(tasks).map((entry) => entry.title)).toEqual(["Ohne"]);
  });
});

describe("the period in the address (C7)", () => {
  const TODAY = "2030-01-15";

  it("reads a month, a week or today's month, and refuses what is no date", () => {
    expect(readPeriod(new URLSearchParams(""), TODAY)).toEqual({
      kind: "month",
      year: 2030,
      month: 1,
    });
    expect(readPeriod(new URLSearchParams("monat=2031-12"), TODAY)).toEqual({
      kind: "month",
      year: 2031,
      month: 12,
    });
    // Any day of a week stands for its Monday.
    expect(readPeriod(new URLSearchParams("woche=2030-01-17"), TODAY)).toEqual({
      kind: "week",
      monday: "2030-01-14",
    });
    for (const wrong of ["monat=2030-13", "monat=2030-1", "woche=morgen", "monat=abc"]) {
      expect(readPeriod(new URLSearchParams(wrong), TODAY)).toEqual({
        kind: "month",
        year: 2030,
        month: 1,
      });
    }
    const written = withPeriod(new URLSearchParams("ansicht=kalender&monat=2030-01"), {
      kind: "week",
      monday: "2030-02-04",
    });
    expect(written.toString()).toBe("ansicht=kalender&woche=2030-02-04");
  });

  it("steps by months and weeks, and keeps the place when the kind changes", () => {
    expect(shiftPeriod({ kind: "month", year: 2030, month: 12 }, 1)).toEqual({
      kind: "month",
      year: 2031,
      month: 1,
    });
    expect(shiftPeriod({ kind: "week", monday: "2030-01-28" }, 1)).toEqual({
      kind: "week",
      monday: "2030-02-04",
    });
    // The month of today goes to the week of today; another month to its first week.
    expect(switchKind({ kind: "month", year: 2030, month: 1 }, "week", TODAY)).toEqual({
      kind: "week",
      monday: "2030-01-14",
    });
    expect(switchKind({ kind: "month", year: 2030, month: 3 }, "week", TODAY)).toEqual({
      kind: "week",
      monday: "2030-02-25",
    });
    // A week that spans two months belongs to the month of its Thursday.
    expect(switchKind({ kind: "week", monday: "2030-01-28" }, "month", TODAY)).toEqual({
      kind: "month",
      year: 2030,
      month: 1,
    });
  });
});

describe("the timeline in the address (C12)", () => {
  it("is read, written, moved by months and switched to and from the month", () => {
    const params = new URLSearchParams("ansicht=kalender&zeitleiste=2030-01");
    const timeline = readPeriod(params, "2026-11-29");
    expect(timeline).toEqual({ kind: "timeline", year: 2030, month: 1 });
    expect(withPeriod(params, shiftPeriod(timeline, 1)).toString()).toBe(
      "ansicht=kalender&zeitleiste=2030-02",
    );
    expect(switchKind(timeline, "month", "2026-11-29")).toEqual({
      kind: "month",
      year: 2030,
      month: 1,
    });
    expect(switchKind({ kind: "month", year: 2030, month: 1 }, "timeline", "2026-11-29")).toEqual(
      timeline,
    );
    // From a week to the month of its Thursday.
    expect(switchKind({ kind: "week", monday: "2029-12-31" }, "timeline", "2026-11-29")).toEqual(
      timeline,
    );
    expect(periodOfToday("timeline", "2026-11-29")).toEqual({
      kind: "timeline",
      year: 2026,
      month: 11,
    });
    // The days of the month only, without the days of other months.
    expect(daysOf(timeline)).toHaveLength(31);
    expect(daysOf(timeline)[0]).toBe("2030-01-01");
  });
});

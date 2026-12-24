import type { TaskSummary } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import {
  dueAfterDrop,
  refusesDrop,
  startAfterDrop,
  targetId,
  targetOf,
  withDue,
} from "./calendar-move";

// Moving a task in the calendar (C7): the new due date from the day it is dropped on.

const task = (extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: "t",
  projectId: "p",
  columnId: "c",
  title: "Router tauschen",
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
const VIENNA = "Europe/Vienna";

describe("a drop in the calendar (C7)", () => {
  it("moves a whole day to the day it is dropped on", () => {
    expect(dueAfterDrop(task({ dueDate: "2030-01-15" }), { day: "2030-01-17" }, VIENNA)).toEqual({
      date: "2030-01-17",
      time: null,
    });
  });

  it("keeps the time on the clocks of who drags, also across a change of summer time", () => {
    // 08:30 in Vienna in winter (UTC+1).
    const timed = task({ dueDate: "2030-03-29", dueAt: "2030-03-29T07:30:00.000Z" });
    const due = dueAfterDrop(timed, { day: "2030-04-01" }, VIENNA);
    expect(due).toEqual({ date: "2030-04-01", time: "08:30" });
    // In summer 08:30 in Vienna is 06:30 UTC.
    expect(withDue(timed, due ?? null, VIENNA).dueAt).toBe("2030-04-01T06:30:00.000Z");
    // In New York the same task is at 03:30 on the 29th, and stays at 03:30.
    expect(dueAfterDrop(timed, { day: "2030-03-30" }, "America/New_York")).toEqual({
      date: "2030-03-30",
      time: "03:30",
    });
  });

  it("changes nothing on the same day, and takes the due date away under „Ohne Fälligkeit“", () => {
    const dated = task({ dueDate: "2030-01-15" });
    expect(dueAfterDrop(dated, { day: "2030-01-15" }, VIENNA)).toBeUndefined();
    expect(dueAfterDrop(dated, { undated: true }, VIENNA)).toBeNull();
    expect(dueAfterDrop(task(), { undated: true }, VIENNA)).toBeUndefined();
    expect(dueAfterDrop(task(), { day: "2030-01-15" }, VIENNA)).toEqual({
      date: "2030-01-15",
      time: null,
    });
    expect(withDue(dated, null, VIENNA)).toMatchObject({ dueDate: null, dueAt: null });
  });

  it("keeps the due date of a repeating task: it moves to another day, not to „Ohne Fälligkeit“", () => {
    const repeating = task({ dueDate: "2030-01-15", recurring: true });
    expect(refusesDrop(repeating, null)).toBe(true);
    expect(refusesDrop(repeating, { date: "2030-01-16", time: null })).toBe(false);
    expect(refusesDrop(task({ dueDate: "2030-01-15" }), null)).toBe(false);
  });

  it("moves the start along, so that the task keeps its length (A3)", () => {
    const long = task({ dueDate: "2030-01-15", startDate: "2030-01-10" });
    expect(startAfterDrop(long, { date: "2030-01-22", time: null }, VIENNA)).toBe("2030-01-17");
    expect(startAfterDrop(long, { date: "2030-01-08", time: null }, VIENNA)).toBe("2030-01-03");
    // Under "Ohne Fälligkeit" and without a start nothing changes.
    expect(startAfterDrop(long, null, VIENNA)).toBeUndefined();
    expect(
      startAfterDrop(task({ dueDate: "2030-01-15" }), { date: "2030-01-22", time: null }, VIENNA),
    ).toBeUndefined();
    // From "Ohne Fälligkeit": a start after the new day comes back to it.
    const undated = task({ startDate: "2030-01-20" });
    expect(startAfterDrop(undated, { date: "2030-01-18", time: null }, VIENNA)).toBe("2030-01-18");
    expect(startAfterDrop(undated, { date: "2030-01-25", time: null }, VIENNA)).toBeUndefined();
    expect(withDue(long, { date: "2030-01-22", time: null }, VIENNA, "2030-01-17")).toMatchObject({
      dueDate: "2030-01-22",
      startDate: "2030-01-17",
    });
  });

  it("names its targets so that the drop finds them again", () => {
    expect(targetOf(targetId({ day: "2030-01-15" }))).toEqual({ day: "2030-01-15" });
    expect(targetOf(targetId({ undated: true }))).toEqual({ undated: true });
    expect(targetOf("day:morgen")).toBeNull();
    expect(targetOf("018f0000-0000-7000-8000-000000000021")).toBeNull();
  });
});

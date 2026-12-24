import type { BoardInfo, TaskSummary } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { byColumn, byPerson, countsOf, totalOf } from "./overview-counts";

// The overview of a project (C10): open, done and overdue, in all, per person and per column.

// Wednesday 15 January 2030, 10:00 in Vienna.
const NOW = new Date("2030-01-15T09:00:00.000Z");
const ZONE = "Europe/Vienna";
const anna = { id: "anna", name: "Anna Kern", initials: "AK" };
const max = { id: "max", name: "max Steiner", initials: "MS" };

const task = (title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: title,
  projectId: "p",
  columnId: "offen",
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

const board: BoardInfo = {
  columns: [
    { id: "offen", name: "Offen", position: 0, done: false },
    { id: "arbeit", name: "In Arbeit", position: 1, done: false },
    { id: "fertig", name: "Erledigt", position: 2, done: true },
  ],
  tasks: [
    task("Gestern fällig", { dueDate: "2030-01-14", assignees: [anna] }),
    // Due at 09:30 today: overdue by the hour on the user's clocks.
    task("Heute früh", { dueDate: "2030-01-15", dueAt: "2030-01-15T08:30:00.000Z" }),
    task("Morgen", { dueDate: "2030-01-16", assignees: [anna, max], columnId: "arbeit" }),
    task("Erledigt und alt", {
      dueDate: "2030-01-01",
      done: true,
      columnId: "fertig",
      assignees: [max],
    }),
  ],
};

describe("the overview of a project (C10)", () => {
  it("counts open with overdue as a part of it, and done never as overdue", () => {
    const counts = countsOf(board.tasks, NOW, ZONE);
    expect(counts).toEqual({ open: 3, done: 1, overdue: 2 });
    expect(totalOf(counts)).toBe(4);
  });

  it("counts per person, a task with two people for both, nobody last", () => {
    expect(byPerson(board, NOW, ZONE)).toEqual([
      { key: "anna", name: "Anna Kern", counts: { open: 2, done: 0, overdue: 1 } },
      { key: "max", name: "max Steiner", counts: { open: 1, done: 1, overdue: 0 } },
      { key: "none", name: null, counts: { open: 1, done: 0, overdue: 1 } },
    ]);
  });

  it("counts per column in the order of the board, empty ones too", () => {
    const columns = byColumn({ ...board, tasks: board.tasks.slice(0, 2) }, NOW, ZONE);
    expect(columns.map((row) => [row.name, row.counts])).toEqual([
      ["Offen", { open: 2, done: 0, overdue: 2 }],
      ["In Arbeit", { open: 0, done: 0, overdue: 0 }],
      ["Erledigt", { open: 0, done: 0, overdue: 0 }],
    ]);
  });

  it("goes by the day on the user's clocks", () => {
    // 23:30 UTC on the 14th: in Vienna already the 15th (today), in New York still the 14th.
    const late = [task("Spät", { dueDate: "2030-01-15", dueAt: "2030-01-14T23:30:00.000Z" })];
    const morning = new Date("2030-01-14T22:00:00.000Z");
    expect(countsOf(late, morning, ZONE).overdue).toBe(0);
    expect(countsOf(late, new Date("2030-01-15T00:00:00.000Z"), "America/New_York").overdue).toBe(
      1,
    );
  });
});

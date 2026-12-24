import type { ColumnInfo, ProjectFieldInfo, TaskSummary } from "@hakerl/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_COLUMNS,
  fieldColumn,
  isSummed,
  nextSort,
  orderedColumns,
  readShownColumns,
  readSort,
  sortRows,
  storeShownColumns,
  sumOf,
  toggleColumn,
  withSort,
} from "./table-columns";

// The table of a project (C6): its sorting and its choice of columns.

const ZONE = "Europe/Vienna";
const columns: ColumnInfo[] = [
  { id: "offen", name: "Offen", position: 0, done: false },
  { id: "arbeit", name: "In Arbeit", position: 1, done: false },
  { id: "fertig", name: "Erledigt", position: 2, done: true },
];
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

const titles = (rows: readonly TaskSummary[]) => rows.map((row) => row.title);

describe("sorting the table (C6)", () => {
  const rows = [
    task("Zaun", { columnId: "arbeit", position: 0, priority: "LOW", assignees: [max] }),
    task("Akku", { columnId: "offen", position: 1, priority: "HIGH", dueDate: "2026-12-02" }),
    task("Bericht 10", { columnId: "offen", position: 0, assignees: [anna] }),
    task("bericht 9", { columnId: "fertig", position: 0, done: true, dueDate: "2026-12-01" }),
  ];

  it("keeps the order of the board without a sorting: by column, then by place", () => {
    expect(titles(sortRows(rows, columns, null, ZONE))).toEqual([
      "Bericht 10",
      "Akku",
      "Zaun",
      "bericht 9",
    ]);
  });

  it("sorts titles as people read them, regardless of case and with numbers as numbers", () => {
    expect(titles(sortRows(rows, columns, { key: "title", direction: "asc" }, ZONE))).toEqual([
      "Akku",
      "bericht 9",
      "Bericht 10",
      "Zaun",
    ]);
    expect(titles(sortRows(rows, columns, { key: "title", direction: "desc" }, ZONE))).toEqual([
      "Zaun",
      "Bericht 10",
      "bericht 9",
      "Akku",
    ]);
  });

  it("puts empty cells last in both directions, and keeps the board's order among equals", () => {
    const asc = sortRows(rows, columns, { key: "assignees", direction: "asc" }, ZONE);
    expect(titles(asc)).toEqual(["Bericht 10", "Zaun", "Akku", "bericht 9"]);
    const desc = sortRows(rows, columns, { key: "assignees", direction: "desc" }, ZONE);
    expect(titles(desc)).toEqual(["Zaun", "Bericht 10", "Akku", "bericht 9"]);
  });

  it("sorts the priority by its rank and the column by the order of the board", () => {
    expect(titles(sortRows(rows, columns, { key: "priority", direction: "desc" }, ZONE))).toEqual([
      "Akku",
      "Zaun",
      "Bericht 10",
      "bericht 9",
    ]);
    expect(titles(sortRows(rows, columns, { key: "column", direction: "desc" }, ZONE))).toEqual([
      "bericht 9",
      "Zaun",
      "Bericht 10",
      "Akku",
    ]);
  });

  it("sorts the due date by the day on the user's clocks, a time before the whole day", () => {
    const due = [
      task("Ganzer Tag", { dueDate: "2026-12-01" }),
      // 23:30 UTC on 30 November is 00:30 on 1 December in Vienna.
      task("Kurz nach Mitternacht", { dueDate: "2026-11-30", dueAt: "2026-11-30T23:30:00.000Z" }),
      task("Vortag", { dueDate: "2026-11-30" }),
      task("Ohne"),
    ];
    expect(titles(sortRows(due, columns, { key: "due", direction: "asc" }, ZONE))).toEqual([
      "Vortag",
      "Kurz nach Mitternacht",
      "Ganzer Tag",
      "Ohne",
    ]);
    // In New York the same moment is still the evening of 30 November.
    expect(
      titles(sortRows(due, columns, { key: "due", direction: "asc" }, "America/New_York")),
    ).toEqual(["Kurz nach Mitternacht", "Vortag", "Ganzer Tag", "Ohne"]);
  });

  it("sorts the checklist by how much of it is done", () => {
    const lists = [
      task("Halb", { subtaskCount: 4, subtaskDoneCount: 2 }),
      task("Keine"),
      task("Fertig", { subtaskCount: 1, subtaskDoneCount: 1 }),
    ];
    expect(titles(sortRows(lists, columns, { key: "subtasks", direction: "desc" }, ZONE))).toEqual([
      "Fertig",
      "Halb",
      "Keine",
    ]);
  });
});

describe("the sorting in the address (C6)", () => {
  it("reads and writes it in German, and goes from up to down to the board's order", () => {
    const params = withSort(new URLSearchParams("ansicht=tabelle"), {
      key: "due",
      direction: "desc",
    });
    expect(params.toString()).toBe("ansicht=tabelle&sortierung=faellig&richtung=ab");
    expect(readSort(params)).toEqual({ key: "due", direction: "desc" });
    expect(readSort(new URLSearchParams("sortierung=unbekannt"))).toBeNull();
    expect(withSort(params, null).toString()).toBe("ansicht=tabelle");

    const first = nextSort(null, "title");
    expect(first).toEqual({ key: "title", direction: "asc" });
    const second = nextSort(first, "title");
    expect(second).toEqual({ key: "title", direction: "desc" });
    expect(nextSort(second, "title")).toBeNull();
    expect(nextSort(second, "due")).toEqual({ key: "due", direction: "asc" });
  });
});

describe("the choice of columns (C6)", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("starts with the default and keeps a choice in this browser, in the table's order", () => {
    expect(readShownColumns()).toEqual(DEFAULT_COLUMNS);
    storeShownColumns(["comments", "due"]);
    expect(readShownColumns()).toEqual(["due", "comments"]);
    window.localStorage.setItem("hakerl:table-columns:v1", '["due","erfunden"]');
    expect(readShownColumns()).toEqual(["due"]);
  });

  it("falls back to the default when the browser keeps nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("kein Speicher");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("kein Speicher");
    });
    expect(() => {
      storeShownColumns(["due"]);
    }).not.toThrow();
    expect(readShownColumns()).toEqual(DEFAULT_COLUMNS);
  });
});

describe("the time in the table (A16)", () => {
  const rows = [
    task("Akku", { estimateMinutes: 60, loggedMinutes: 90 }),
    task("Bericht", { estimateMinutes: null, loggedMinutes: 0 }),
    task("Zaun", { estimateMinutes: 30, loggedMinutes: 15 }),
  ];

  it("sorts by estimate and by time spent, with nothing last", () => {
    expect(titles(sortRows(rows, columns, { key: "estimate", direction: "asc" }, ZONE))).toEqual([
      "Zaun",
      "Akku",
      "Bericht",
    ]);
    expect(titles(sortRows(rows, columns, { key: "logged", direction: "desc" }, ZONE))).toEqual([
      "Akku",
      "Zaun",
      "Bericht",
    ]);
    expect(readSort(new URLSearchParams("sortierung=schaetzung&richtung=ab"))).toEqual({
      key: "estimate",
      direction: "desc",
    });
  });

  it("adds up the minutes of the rows", () => {
    expect(sumOf(rows, "estimate")).toBe(90);
    expect(sumOf(rows, "logged")).toBe(105);
    expect(sumOf([], "logged")).toBe(0);
  });
});

describe("own fields in the table (A15)", () => {
  const STAGE = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0001";
  const HOURS = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0002";
  const NOTE = "0b9e3f0c-7c4e-4b55-9a51-3d7d2c1a0003";
  const fields: ProjectFieldInfo[] = [
    {
      id: STAGE,
      name: "Phase",
      kind: "CHOICE",
      options: [
        { id: "plan", name: "Zuerst Planung" },
        { id: "bau", name: "Bau" },
      ],
      used: 2,
    },
    { id: HOURS, name: "Stunden", kind: "NUMBER", options: [], used: 2 },
    { id: NOTE, name: "Notiz", kind: "TEXT", options: [], used: 1 },
  ];
  const rows = [
    task("Akku", { fields: { [STAGE]: "bau", [HOURS]: 2.5 } }),
    task("Bericht", { fields: { [NOTE]: "kurz" } }),
    task("Zaun", { fields: { [STAGE]: "plan", [HOURS]: 0.1 } }),
  ];

  it("puts the fields after the fixed columns, in the order of the project", () => {
    expect(
      orderedColumns([fieldColumn(NOTE), "due", fieldColumn(STAGE), "done", "field:fremd"], fields),
    ).toEqual(["done", "due", fieldColumn(STAGE), fieldColumn(NOTE)]);
  });

  it("switches a field on and off and keeps the fields of other projects", () => {
    const start = toggleColumn(["due", "field:anderes"], fieldColumn(HOURS), true);
    expect(start).toEqual(["due", "field:anderes", fieldColumn(HOURS)]);
    expect(toggleColumn(start, "done", true)).toEqual([
      "done",
      "due",
      "field:anderes",
      fieldColumn(HOURS),
    ]);
    expect(toggleColumn(start, fieldColumn(HOURS), false)).toEqual(["due", "field:anderes"]);
  });

  it("keeps the fields in this browser", () => {
    storeShownColumns(["due", fieldColumn(HOURS)]);
    expect(readShownColumns()).toEqual(["due", fieldColumn(HOURS)]);
    window.localStorage.clear();
  });

  it("sorts a choice by the order of its values and a number by size, nothing last", () => {
    const byStage = { key: fieldColumn(STAGE), direction: "asc" } as const;
    expect(titles(sortRows(rows, columns, byStage, ZONE, fields))).toEqual([
      "Zaun",
      "Akku",
      "Bericht",
    ]);
    const byHours = { key: fieldColumn(HOURS), direction: "desc" } as const;
    expect(titles(sortRows(rows, columns, byHours, ZONE, fields))).toEqual([
      "Akku",
      "Zaun",
      "Bericht",
    ]);
  });

  it("names a field in the address and reads it back", () => {
    const params = withSort(new URLSearchParams(), {
      key: fieldColumn(HOURS),
      direction: "desc",
    });
    expect(params.get("sortierung")).toBe(`feld-${HOURS}`);
    expect(readSort(params)).toEqual({ key: fieldColumn(HOURS), direction: "desc" });
    expect(readSort(new URLSearchParams("sortierung=feld-kaputt"))).toBeNull();
  });

  it("adds up fields with numbers only", () => {
    expect(isSummed(fieldColumn(HOURS), fields)).toBe(true);
    expect(isSummed(fieldColumn(STAGE), fields)).toBe(false);
    expect(isSummed("estimate", fields)).toBe(true);
    expect(sumOf(rows, fieldColumn(HOURS))).toBe(2.6);
  });
});

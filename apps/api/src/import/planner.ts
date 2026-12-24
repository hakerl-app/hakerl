import {
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_TASKS,
  IMPORT_PER_TASK,
  type ImportPlan,
  type ImportTask,
  type TaskPriority,
} from "@hakerl/shared";

import { clean, colorFor, ImportRefused, Notes } from "./notes.js";
import { type Cell, type Row } from "./xlsx.js";

/**
 * The Excel export of a plan in Microsoft Planner (F3), as rows of its first sheet, turned
 * into a plan of Hakerl: bucket → column, "Abgeschlossen" → done, priority, checklist →
 * subtasks, labels, people, description, start and due date. A repeating task comes as a
 * single one, with a note. Header rows in German and English; rows with details of the plan
 * above the table are skipped, and give the name of the plan when they have it.
 */
type Field =
  | "title"
  | "bucket"
  | "progress"
  | "priority"
  | "assigned"
  | "start"
  | "due"
  | "completed"
  | "recurring"
  | "checklist"
  | "labels"
  | "description";

const HEADERS: Record<Field, readonly string[]> = {
  title: ["task name", "aufgabenname", "name der aufgabe", "aufgabe"],
  bucket: ["bucket name", "bucketname", "bucket"],
  progress: ["progress", "fortschritt", "status"],
  priority: ["priority", "priorität"],
  assigned: ["assigned to", "zugewiesen an", "zugewiesen zu"],
  start: ["start date", "startdatum", "anfangsdatum"],
  due: ["due date", "fälligkeitsdatum", "fällig am"],
  completed: ["completed date", "abgeschlossen am", "abschlussdatum"],
  recurring: ["is recurring", "ist wiederkehrend", "wiederkehrend"],
  checklist: ["checklist items", "checklistenelemente", "prüflistenelemente", "checkliste"],
  labels: ["labels", "bezeichnungen", "kategorien"],
  description: ["description", "beschreibung", "notizen"],
};
const PLAN_NAME = ["plan name", "planname", "name des plans", "plan"];
const DONE = new Set(["completed", "abgeschlossen", "erledigt", "fertig"]);
const YES = new Set(["true", "yes", "ja", "wahr", "1"]);
/** The longest address of e-mail; a longer text with "@" is taken as a name. */
const EMAIL_MAX = 320;
/** The column for tasks without a bucket. */
const NO_BUCKET = "Aufgaben";

const PRIORITY: Record<string, { priority: TaskPriority; starred: boolean }> = {
  urgent: { priority: "HIGH", starred: true },
  dringend: { priority: "HIGH", starred: true },
  important: { priority: "HIGH", starred: false },
  wichtig: { priority: "HIGH", starred: false },
  medium: { priority: "MEDIUM", starred: false },
  mittel: { priority: "MEDIUM", starred: false },
  low: { priority: "LOW", starred: false },
  niedrig: { priority: "LOW", starred: false },
};

const textOf = (cell: Cell | undefined) => clean(cell?.text);
const pad = (value: number) => String(value).padStart(2, "0");

/** A real calendar day as "YYYY-MM-DD", or null. */
function day(year: number, month: number, date: number): string | null {
  if (year < 1900 || year > 2200) return null;
  const value = new Date(Date.UTC(year, month - 1, date));
  if (value.getUTCFullYear() !== year || value.getUTCMonth() !== month - 1) return null;
  return `${String(year)}-${pad(month)}-${pad(date)}`;
}

/**
 * A date of a cell: an Excel number of days (since 30 December 1899), or a text as Planner
 * writes it in German ("15.12.2026"), in English ("12/15/2026") or as ISO ("2026-12-15"); a
 * time after the date is left out. Null for an empty cell; false for one that is no date.
 */
export function dateOf(cell: Cell | undefined): string | null | false {
  const text = textOf(cell);
  if (text === "") return null;
  if (cell?.number) {
    const serial = Number(text);
    if (!Number.isFinite(serial) || serial < 1 || serial > 120_000) return false;
    const value = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
    return value.toISOString().slice(0, 10);
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (iso) return day(Number(iso[1]), Number(iso[2]), Number(iso[3])) ?? false;
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\b/.exec(text);
  if (german) {
    const year = Number(german[3]);
    return day(year < 100 ? 2000 + year : year, Number(german[2]), Number(german[1])) ?? false;
  }
  const english = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(text);
  if (english) {
    const year = Number(english[3]);
    return day(year < 100 ? 2000 + year : year, Number(english[1]), Number(english[2])) ?? false;
  }
  return false;
}

/** Several values in one cell, as Planner writes them: separated by ";". */
const several = (cell: Cell | undefined) =>
  textOf(cell)
    .split(";")
    .map((entry) => clean(entry))
    .filter((entry) => entry !== "");

/** Finds the header row: the first row that names a title and a bucket. */
function headerOf(rows: readonly Row[]): { at: number; columns: Map<Field, number> } {
  for (const [at, row] of rows.slice(0, 30).entries()) {
    const names = row.map((cell) => textOf(cell).toLowerCase());
    const columns = new Map<Field, number>();
    for (const [field, options] of Object.entries(HEADERS) as [Field, readonly string[]][]) {
      // Whole names only: "Completed Checklist Items" is no "Checklist Items".
      const index = names.findIndex((name) => options.includes(name));
      if (index >= 0) columns.set(field, index);
    }
    if (columns.has("title") && columns.has("bucket")) return { at, columns };
  }
  throw new ImportRefused("NOT_PLANNER");
}

/**
 * @param fallbackName the name when the file names no plan, e.g. the name of the file
 */
export function readPlanner(rows: readonly Row[], fallbackName: string): ImportPlan {
  const { at, columns } = headerOf(rows);
  const notes = new Notes();
  const cell = (row: Row, field: Field) => {
    const index = columns.get(field);
    return index === undefined ? undefined : row[index];
  };
  // The name of the plan, from the rows above the table.
  let name = clean(fallbackName) || "Import";
  for (const row of rows.slice(0, at)) {
    if (PLAN_NAME.includes(textOf(row[0]).replace(/:$/, "").toLowerCase()) && textOf(row[1])) {
      name = textOf(row[1]);
    }
  }
  const buckets: string[] = [];
  const tasks: ImportTask[] = [];
  const dated = (row: Row, field: Field) => {
    const value = dateOf(cell(row, field));
    if (value === false) {
      notes.add("DATE_UNREADABLE");
      return null;
    }
    return value;
  };
  for (const row of rows.slice(at + 1)) {
    if (row.every((entry) => textOf(entry) === "")) continue;
    const title = textOf(cell(row, "title"));
    if (title === "") {
      notes.add("UNTITLED_SKIPPED");
      continue;
    }
    if (tasks.length >= IMPORT_MAX_TASKS) {
      throw new ImportRefused("TOO_MANY_TASKS", { max: IMPORT_MAX_TASKS });
    }
    const bucket = notes.cut(textOf(cell(row, "bucket")) || NO_BUCKET, "columnName");
    let column = buckets.indexOf(bucket);
    if (column < 0) {
      if (buckets.length >= IMPORT_MAX_COLUMNS) {
        throw new ImportRefused("TOO_MANY_COLUMNS", { max: IMPORT_MAX_COLUMNS });
      }
      buckets.push(bucket);
      column = buckets.length - 1;
    }
    const progress = textOf(cell(row, "progress")).toLowerCase();
    const done = DONE.has(progress) || textOf(cell(row, "completed")) !== "";
    const priority = PRIORITY[textOf(cell(row, "priority")).toLowerCase()] ?? {
      priority: "NONE" as const,
      starred: false,
    };
    if (YES.has(textOf(cell(row, "recurring")).toLowerCase())) notes.add("RECURRENCE_DROPPED");
    const due = dated(row, "due");
    let start = dated(row, "start");
    if (start !== null && due !== null && start > due) {
      notes.add("START_AFTER_DUE");
      start = null;
    }
    const labelNames = [
      ...new Set(several(cell(row, "labels")).map((label) => notes.cut(label, "label"))),
    ];
    tasks.push({
      title: notes.cut(title, "title"),
      description: notes.cut((cell(row, "description")?.text ?? "").trim(), "description"),
      column,
      done,
      due: due === null ? null : { date: due, time: null },
      start,
      priority: priority.priority,
      starred: priority.starred,
      labels: notes
        .keep(labelNames, IMPORT_PER_TASK.labels)
        .map((label) => ({ name: label, color: colorFor(label) })),
      people: notes.keep(several(cell(row, "assigned")), IMPORT_PER_TASK.people).map((entry) => {
        // Lower case first: some letters grow when lowered ("İ" becomes two characters).
        const email = entry.toLowerCase();
        return entry.includes("@") && email.length <= EMAIL_MAX
          ? { name: null, email }
          : { name: notes.cut(entry, "personName"), email: null };
      }),
      // Which items are ticked the export does not say: in a done task all are.
      subtasks: notes
        .keep(several(cell(row, "checklist")), IMPORT_PER_TASK.subtasks)
        .map((item) => ({ title: notes.cut(item, "subtask"), done })),
      comments: [],
      links: [],
    });
  }
  if (tasks.length === 0) throw new ImportRefused("NO_TASKS");
  return {
    source: "planner",
    name: notes.cut(name, "projectName"),
    columns: buckets,
    tasks,
    notes: notes.list(),
  };
}

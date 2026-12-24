import {
  type ColumnInfo,
  dueDay,
  type ProjectFieldInfo,
  TASK_PRIORITIES,
  type TaskSummary,
} from "@hakerl/shared";

// The table of a project (C6): which columns it has, which of them are shown, and how its
// rows are sorted. Everything here works on the tasks of the board; the sorting lives in the
// address of the page like the filters, the choice of columns in the browser.

/** The columns a table can show besides the title, which is always there. */
export const TABLE_COLUMNS = [
  "done",
  "column",
  "assignees",
  "start",
  "due",
  "deadline",
  "priority",
  "labels",
  "customer",
  "subtasks",
  "progress",
  "estimate",
  "logged",
  "comments",
  "attachments",
] as const;
export type TableColumn = (typeof TABLE_COLUMNS)[number];

/**
 * The column of an own field of the project (A15): "field:" and the id of the field. Such
 * columns stand after the fixed ones, in the order of the fields.
 */
export type FieldColumn = `field:${string}`;
export type ShownColumn = TableColumn | FieldColumn;

const FIELD_PREFIX = "field:";
export const fieldColumn = (fieldId: string): FieldColumn => `field:${fieldId}`;
export const isFieldColumn = (column: string): column is FieldColumn =>
  column.startsWith(FIELD_PREFIX);
export const fieldIdOf = (column: FieldColumn): string => column.slice(FIELD_PREFIX.length);

/** The shown columns in the order of the table: fixed ones, then the project's fields. */
export function orderedColumns(
  shown: readonly ShownColumn[],
  fields: readonly ProjectFieldInfo[],
): ShownColumn[] {
  return [
    ...TABLE_COLUMNS.filter((column) => shown.includes(column)),
    ...fields.map((field) => fieldColumn(field.id)).filter((column) => shown.includes(column)),
  ];
}

/** At most so many field columns are kept; fields of every project share one choice. */
const FIELD_COLUMNS_KEPT = 200;

/** The choice after one column was switched on or off. */
export function toggleColumn(
  shown: readonly ShownColumn[],
  column: ShownColumn,
  on: boolean,
): ShownColumn[] {
  const fixed = TABLE_COLUMNS.filter((entry) => (entry === column ? on : shown.includes(entry)));
  const fields = shown.filter(isFieldColumn).filter((entry) => entry !== column);
  if (on && isFieldColumn(column)) fields.push(column);
  return [...fixed, ...fields.slice(-FIELD_COLUMNS_KEPT)];
}

/** What a table shows at first. */
export const DEFAULT_COLUMNS: readonly TableColumn[] = [
  "done",
  "column",
  "assignees",
  "due",
  "priority",
  "labels",
];

/** What a table can be sorted by: the title and every column. */
export type SortKey = "title" | ShownColumn;
export type SortDirection = "asc" | "desc";
export interface TableSort {
  readonly key: SortKey;
  readonly direction: SortDirection;
}

/** Names in the address. German, like the texts of the interface and the filters. */
const SORT_PARAMS: Record<"title" | TableColumn, string> = {
  title: "titel",
  done: "erledigt",
  column: "spalte",
  assignees: "zustaendig",
  start: "start",
  due: "faellig",
  deadline: "harter-termin",
  priority: "prioritaet",
  labels: "labels",
  customer: "kunde",
  subtasks: "unteraufgaben",
  progress: "fortschritt",
  estimate: "schaetzung",
  logged: "erfasst",
  comments: "kommentare",
  attachments: "anhaenge",
};
const SORT_PARAM = "sortierung";
const DIRECTION_PARAM = "richtung";
/** A field in the address: "feld-" and its id. */
const FIELD_SORT = /^feld-([0-9a-f-]{36})$/;

const sortParamOf = (key: SortKey) =>
  isFieldColumn(key) ? `feld-${fieldIdOf(key)}` : SORT_PARAMS[key];

/** The sorting the address asks for, or null for the order of the board. */
export function readSort(params: URLSearchParams): TableSort | null {
  const name = params.get(SORT_PARAM) ?? "";
  const field = FIELD_SORT.exec(name)?.[1];
  const key: SortKey | undefined =
    field === undefined
      ? (Object.keys(SORT_PARAMS) as (keyof typeof SORT_PARAMS)[]).find(
          (entry) => SORT_PARAMS[entry] === name,
        )
      : fieldColumn(field);
  if (!key) return null;
  return { key, direction: params.get(DIRECTION_PARAM) === "ab" ? "desc" : "asc" };
}

/** The address with this sorting; null goes back to the order of the board. */
export function withSort(params: URLSearchParams, sort: TableSort | null): URLSearchParams {
  const next = new URLSearchParams(params);
  if (sort === null) {
    next.delete(SORT_PARAM);
    next.delete(DIRECTION_PARAM);
  } else {
    next.set(SORT_PARAM, sortParamOf(sort.key));
    next.set(DIRECTION_PARAM, sort.direction === "desc" ? "ab" : "auf");
  }
  return next;
}

/** One click on the head of a column: ascending, then descending, then the board's order. */
export function nextSort(current: TableSort | null, key: SortKey): TableSort | null {
  if (current?.key !== key) return { key, direction: "asc" };
  return current.direction === "asc" ? { key, direction: "desc" } : null;
}

/** The order of the board: by column, then by the place in the column. */
export function boardOrder(
  tasks: readonly TaskSummary[],
  columns: readonly ColumnInfo[],
): TaskSummary[] {
  const place = new Map(columns.map((column, index) => [column.id, index]));
  return [...tasks].sort(
    (a, b) =>
      (place.get(a.columnId) ?? 0) - (place.get(b.columnId) ?? 0) ||
      a.position - b.position ||
      a.id.localeCompare(b.id),
  );
}

type Value = string | number | null;

const collator = new Intl.Collator("de", { sensitivity: "base", numeric: true });

/**
 * The value a task is sorted by. Null for "nothing there": such rows stand last in both
 * directions, as an empty cell says nothing about order.
 */
function valueOf(
  task: TaskSummary,
  key: SortKey,
  columns: ReadonlyMap<string, number>,
  timeZone: string,
  fields: ReadonlyMap<string, ProjectFieldInfo>,
): Value {
  if (isFieldColumn(key)) {
    const field = fields.get(fieldIdOf(key));
    const value = task.fields?.[fieldIdOf(key)];
    if (!field || value === undefined) return null;
    if (field.kind !== "CHOICE") return value;
    // A choice sorts in the order of its values, not by their names.
    const index = field.options.findIndex((option) => option.id === value);
    return index < 0 ? null : index;
  }
  switch (key) {
    case "title":
      return task.title;
    case "done":
      return task.done ? 1 : 0;
    case "column":
      return columns.get(task.columnId) ?? null;
    case "assignees":
      return task.assignees[0]?.name ?? null;
    case "start":
      return task.startDate ?? null;
    case "deadline":
      return task.deadline ?? null;
    case "due": {
      const day = dueDay(task, timeZone);
      if (day === null) return null;
      // On the same day a task with a time comes first, by its time; one without after.
      const time = task.dueAt
        ? new Intl.DateTimeFormat("en-GB", {
            timeZone,
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(new Date(task.dueAt))
        : "99:99";
      return `${day} ${time}`;
    }
    case "priority":
      return task.priority === "NONE" ? null : TASK_PRIORITIES.indexOf(task.priority);
    case "labels":
      return task.labels[0]?.name ?? null;
    case "customer":
      return task.customer?.name ?? null;
    case "subtasks":
      return task.subtaskCount === 0 ? null : task.subtaskDoneCount / task.subtaskCount;
    case "progress":
      return task.progress ?? 0;
    case "estimate":
      return task.estimateMinutes ?? null;
    case "logged":
      return task.loggedMinutes === undefined || task.loggedMinutes === 0
        ? null
        : task.loggedMinutes;
    case "comments":
      return task.commentCount === 0 ? null : task.commentCount;
    case "attachments":
      return task.attachmentCount === 0 ? null : task.attachmentCount;
  }
}

function compare(a: Value, b: Value): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

/**
 * The rows of the table: in the order of the board, or sorted. Equal values keep the order of
 * the board, so that a sorted table does not shuffle with every reload.
 */
export function sortRows(
  tasks: readonly TaskSummary[],
  columns: readonly ColumnInfo[],
  sort: TableSort | null,
  timeZone: string,
  fields: readonly ProjectFieldInfo[] = [],
): TaskSummary[] {
  const ordered = boardOrder(tasks, columns);
  if (sort === null) return ordered;
  const place = new Map(columns.map((column, index) => [column.id, index]));
  const byId = new Map(fields.map((field) => [field.id, field]));
  const sign = sort.direction === "asc" ? 1 : -1;
  const keyed = ordered.map((task, index) => ({
    task,
    index,
    value: valueOf(task, sort.key, place, timeZone, byId),
  }));
  keyed.sort((a, b) => {
    if (a.value === null || b.value === null) {
      if (a.value === b.value) return a.index - b.index;
      return a.value === null ? 1 : -1;
    }
    return sign * compare(a.value, b.value) || a.index - b.index;
  });
  return keyed.map((entry) => entry.task);
}

const STORAGE_KEY = "hakerl:table-columns:v1";

/** The columns this browser chose to show; the default without a choice or without storage. */
export function readShownColumns(): ShownColumn[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!Array.isArray(raw)) return [...DEFAULT_COLUMNS];
    // Known columns in the order of the table, then the fields; their projects sort them.
    const fields = raw.filter(
      (entry): entry is FieldColumn => typeof entry === "string" && isFieldColumn(entry),
    );
    return [
      ...TABLE_COLUMNS.filter((column) => raw.includes(column)),
      ...new Set(fields.slice(-FIELD_COLUMNS_KEPT)),
    ];
  } catch {
    return [...DEFAULT_COLUMNS];
  }
}

/** Keeps the choice for this browser; without storage it holds for this page only. */
export function storeShownColumns(columns: readonly ShownColumn[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(columns));
  } catch {
    // Private window or storage switched off: the choice is not kept.
  }
}

/** The columns that add up below the table (A16): minutes of the shown rows. */
export const SUMMED_COLUMNS: readonly TableColumn[] = ["estimate", "logged"];

/** True for a column with a sum: the times, and fields with numbers (A15). */
export function isSummed(column: ShownColumn, fields: readonly ProjectFieldInfo[]): boolean {
  if (!isFieldColumn(column)) return SUMMED_COLUMNS.includes(column);
  return fields.some((field) => field.id === fieldIdOf(column) && field.kind === "NUMBER");
}

/** The sum of a summed column over the rows: minutes for the times, else the numbers. */
export function sumOf(tasks: readonly TaskSummary[], column: ShownColumn): number {
  if (isFieldColumn(column)) {
    const id = fieldIdOf(column);
    const sum = tasks.reduce((total, task) => {
      const value = task.fields?.[id];
      return total + (typeof value === "number" ? value : 0);
    }, 0);
    // Numbers have at most four places after the comma; the sum keeps no more either.
    return Math.round(sum * 10_000) / 10_000;
  }
  return tasks.reduce(
    (sum, task) =>
      sum + (column === "estimate" ? (task.estimateMinutes ?? 0) : (task.loggedMinutes ?? 0)),
    0,
  );
}

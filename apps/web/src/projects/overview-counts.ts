import { type BoardInfo, planState, type TaskSummary } from "@hakerl/shared";

// The overview of a project (C10): how many tasks are open, done and overdue, in all, per
// person and per column. Everything is counted from the tasks of the board; what lies in the
// archive does not count. Overdue is a part of open.

/** The three numbers of a group of tasks. "open" includes the overdue ones. */
export interface Counts {
  readonly open: number;
  readonly done: number;
  readonly overdue: number;
}

/** One bar of a chart: what it stands for, and its numbers. */
export interface CountRow {
  /** The id of the person or column; "none" for nobody. */
  readonly key: string;
  /** The name from the data; null for "nobody". */
  readonly name: string | null;
  readonly counts: Counts;
}

export function countsOf(tasks: readonly TaskSummary[], now: Date, timeZone: string): Counts {
  let open = 0;
  let done = 0;
  let overdue = 0;
  for (const task of tasks) {
    if (task.done) {
      done += 1;
      continue;
    }
    open += 1;
    if (planState(task, now, timeZone) === "overdue") overdue += 1;
  }
  return { open, done, overdue };
}

/** The total of a row: open (with overdue) and done. */
export const totalOf = (counts: Counts) => counts.open + counts.done;

/**
 * Per person: a task with two people counts for both. People by name, "nobody" last; only
 * people who have tasks.
 */
export function byPerson(board: BoardInfo, now: Date, timeZone: string): CountRow[] {
  const people = new Map<string, { name: string; tasks: TaskSummary[] }>();
  const nobody: TaskSummary[] = [];
  for (const task of board.tasks) {
    if (task.assignees.length === 0) nobody.push(task);
    for (const person of task.assignees) {
      const entry = people.get(person.id) ?? { name: person.name, tasks: [] };
      entry.tasks.push(task);
      people.set(person.id, entry);
    }
  }
  const rows: CountRow[] = [...people.entries()]
    .sort(([, a], [, b]) => a.name.localeCompare(b.name, "de"))
    .map(([key, entry]) => ({
      key,
      name: entry.name,
      counts: countsOf(entry.tasks, now, timeZone),
    }));
  if (nobody.length > 0) {
    rows.push({ key: "none", name: null, counts: countsOf(nobody, now, timeZone) });
  }
  return rows;
}

/** Per column, in the order of the board; empty columns too. */
export function byColumn(board: BoardInfo, now: Date, timeZone: string): CountRow[] {
  return board.columns.map((column) => ({
    key: column.id,
    name: column.name,
    counts: countsOf(
      board.tasks.filter((task) => task.columnId === column.id),
      now,
      timeZone,
    ),
  }));
}

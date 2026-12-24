import type { TaskEventField, TaskEventKind, TaskEventValue } from "@hakerl/shared";

import { type StoredValue, wordsOf } from "../fields/field-values.js";

/** What the history compares of a task before and after a change. */
export interface HistoryFields {
  readonly projectId: string;
  readonly columnId: string;
  readonly position: number;
  readonly title: string;
  readonly description: string;
  readonly done: boolean;
  readonly archivedAt: Date | null;
  readonly dueDate: Date | null;
  readonly dueAt: Date | null;
  readonly startDate: Date | null;
  readonly deadline: Date | null;
  readonly priority: string;
  readonly starred: boolean;
  readonly progress: number | null;
  readonly estimateMinutes: number | null;
  readonly milestone: boolean;
  readonly recurrence: unknown;
  readonly customer: { id: string; name: string } | null;
  readonly assignees: readonly { user: { id: string; name: string } }[];
  readonly labels: readonly { label: { id: string; name: string } }[];
  /** The values of own fields (A15). */
  readonly fieldValues: readonly StoredValue[];
}

/** One entry of a change, before it is given its task, project and person. */
export interface Change {
  readonly kind: TaskEventKind;
  readonly field?: TaskEventField;
  readonly before?: TaskEventValue;
  readonly after?: TaskEventValue;
}

/**
 * Fields whose entries carry no values: they say only that the field changed. Two changes of
 * one of them cannot be told apart, so a second one never counts as going back.
 */
export const FIELDS_WITHOUT_VALUES: ReadonlySet<TaskEventField> = new Set([
  "description",
  "recurrence",
]);

const day = (value: Date | null) => (value === null ? null : value.toISOString().slice(0, 10));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The entries of a change of one task (A12): one per field that changed, done and archive as
 * kinds of their own, a move to another project, and a new place on the board. A description
 * and a repetition say only that they changed. Where a card goes because it was checked off
 * or opened again (the done column), that is part of "done", not a place of its own.
 */
export function changesOf(
  before: HistoryFields,
  after: HistoryFields,
  columnName: (id: string) => string | null,
): Change[] {
  const changes: Change[] = [];
  const field = (name: TaskEventField, a: TaskEventValue, b: TaskEventValue) => {
    if (!same(a, b)) changes.push({ kind: "CHANGED", field: name, before: a, after: b });
  };
  field("title", before.title, after.title);
  if (before.description !== after.description) {
    changes.push({ kind: "CHANGED", field: "description" });
  }
  const due = (task: HistoryFields) =>
    task.dueDate === null
      ? null
      : { date: day(task.dueDate), at: task.dueAt?.toISOString() ?? null };
  field("due", due(before), due(after));
  field("start", day(before.startDate), day(after.startDate));
  field("deadline", day(before.deadline), day(after.deadline));
  field("priority", before.priority, after.priority);
  field("starred", before.starred, after.starred);
  field("progress", before.progress, after.progress);
  field("estimate", before.estimateMinutes, after.estimateMinutes);
  field("milestone", before.milestone, after.milestone);
  if (!same(before.recurrence, after.recurrence)) {
    changes.push({ kind: "CHANGED", field: "recurrence" });
  }
  const people = (task: HistoryFields) =>
    task.assignees
      .map((entry) => ({ id: entry.user.id, name: entry.user.name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  field("assignees", people(before), people(after));
  const labels = (task: HistoryFields) =>
    task.labels
      .map((entry) => ({ id: entry.label.id, name: entry.label.name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  field("labels", labels(before), labels(after));
  const customer = (task: HistoryFields) =>
    task.customer ? { id: task.customer.id, name: task.customer.name } : null;
  field("customer", customer(before), customer(after));
  // Own fields (A15), one entry each, with the name of the field and the value in words. A
  // move to another project is one entry of its own: what went along is not named again.
  if (before.projectId === after.projectId) {
    const ids = new Set([...before.fieldValues, ...after.fieldValues].map((row) => row.fieldId));
    for (const fieldId of ids) {
      const was = before.fieldValues.find((row) => row.fieldId === fieldId);
      const now = after.fieldValues.find((row) => row.fieldId === fieldId);
      const wasValue = was ? wordsOf(was) : null;
      const nowValue = now ? wordsOf(now) : null;
      if (wasValue === nowValue) continue;
      const name = (now ?? was)?.field.name ?? "";
      // The project of the field: who may read the entry, also once the field is gone (A17).
      const projectId = (now ?? was)?.field.projectId ?? null;
      changes.push({
        kind: "CHANGED",
        field: "field",
        before: { fieldId, name, value: wasValue, projectId },
        after: { fieldId, name, value: nowValue, projectId },
      });
    }
  }

  if (before.done !== after.done) changes.push({ kind: after.done ? "DONE" : "REOPENED" });
  if ((before.archivedAt === null) !== (after.archivedAt === null)) {
    changes.push({ kind: after.archivedAt ? "ARCHIVED" : "UNARCHIVED" });
  }
  if (before.projectId !== after.projectId) {
    changes.push({
      kind: "MOVED",
      before: { projectId: before.projectId },
      after: { projectId: after.projectId },
    });
  } else if (
    before.done === after.done &&
    (before.columnId !== after.columnId || before.position !== after.position)
  ) {
    // Column and place, before and after: what a replay of the board would need.
    const place = (task: HistoryFields) => ({
      columnId: task.columnId,
      column: columnName(task.columnId),
      position: task.position,
    });
    changes.push({ kind: "PLACED", before: place(before), after: place(after) });
  }
  return changes;
}

import type { UserSummary } from "./directory.js";

// The history of a task (A12): who changed what, and when. Every entry has the value before
// and after as a short value; a description and a comment are only "changed", never their
// text. Changes of the same field by the same person within five minutes are one entry.

export const TASK_EVENT_KINDS = [
  "CREATED",
  "CHANGED",
  "PLACED",
  "MOVED",
  "DONE",
  "REOPENED",
  "ARCHIVED",
  "UNARCHIVED",
  "TRASHED",
  "RESTORED",
  "SUBTASK_ADDED",
  "SUBTASK_CHANGED",
  "SUBTASK_REMOVED",
  "COMMENT_ADDED",
  "COMMENT_REMOVED",
  "ATTACHMENT_ADDED",
  "ATTACHMENT_REMOVED",
  "RELATION_ADDED",
  "RELATION_REMOVED",
  "MERGED",
  "HANDED_OVER",
  "NEXT_IN_SERIES",
  "APPROVAL_ASKED",
  "APPROVAL_GRANTED",
  "APPROVAL_REFUSED",
  "APPROVAL_WITHDRAWN",
] as const;
export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];

/** The fields of a task whose changes the history names one by one. */
export const TASK_EVENT_FIELDS = [
  "title",
  "description",
  "due",
  "start",
  /** The hard deadline (A20). */
  "deadline",
  "priority",
  "starred",
  "assignees",
  "labels",
  "customer",
  "progress",
  "milestone",
  "recurrence",
  /** The cover picture of the card (C15): before and after the name of the attachment. */
  "cover",
  /** The estimate in minutes (A16). */
  "estimate",
  /** The value of an own field (A15): before and after `{ fieldId, name, value }`. */
  "field",
] as const;
export type TaskEventField = (typeof TASK_EVENT_FIELDS)[number];

/** Five minutes: changes of one field by one person within them are one entry. */
export const HISTORY_MERGE_MS = 5 * 60 * 1000;

/** How many entries one page of the history holds. */
export const HISTORY_PAGE = 50;

/**
 * A short value of an entry. Projects and other tasks are named only when the reader can see
 * them; else their name is null and the interface says "ein anderes Projekt".
 */
export type TaskEventValue =
  | string
  | number
  | boolean
  | null
  | { readonly [key: string]: TaskEventValue }
  | readonly TaskEventValue[];

/**
 * What made a change instead of a person's own hand (spec 4.20): a button, a rule,
 * the form of a project, or a mail to the own address for tasks (F6).
 */
export const TASK_EVENT_VIA_KINDS = ["BUTTON", "RULE", "FORM", "EMAIL"] as const;
export type TaskEventViaKind = (typeof TASK_EVENT_VIA_KINDS)[number];

/**
 * A change made by a button, a rule or the form of a project. The name is the one it had
 * then; null for a reader who does not see the project it belongs to.
 */
export interface TaskEventVia {
  readonly kind: TaskEventViaKind;
  readonly name: string | null;
}

export interface TaskHistoryEntry {
  readonly id: string;
  /** When it happened; for entries that were folded together, the last change. */
  readonly at: string;
  /** Who did it; null once the account is deleted (I6). */
  readonly actor: UserSummary | null;
  readonly kind: TaskEventKind;
  readonly field: TaskEventField | null;
  readonly before: TaskEventValue;
  readonly after: TaskEventValue;
  /** Set when the entry belongs to a change of many tasks at once (G4). */
  readonly batch: boolean;
  /** Set when a button, a rule or the form made the change (E3, E4, E5). */
  readonly via: TaskEventVia | null;
}

/** One page of GET /api/tasks/:id/history, newest first. */
export interface TaskHistoryPage {
  readonly entries: readonly TaskHistoryEntry[];
  /** Pass as `before` for the next page; null when there is none. */
  readonly next: string | null;
}

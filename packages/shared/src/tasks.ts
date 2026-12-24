import { z } from "zod";

import type { Language } from "./language.js";
import type { ApprovalSign } from "./approvals.js";
import type { AttachmentInfo } from "./attachments.js";
import { DESIGN_TOKENS } from "./design-tokens.generated.js";
import type { CustomerInfo, UserSummary } from "./directory.js";
import { calendarDateSchema, dueInputSchema } from "./due.js";
import type { ProjectColor, ProjectRole } from "./projects.js";
import { type RecurrenceRule, recurrenceRuleSchema } from "./recurrence.js";
import { type FieldValue, FIELDS_PER_PROJECT, fieldValueSchema } from "./fields.js";
import { estimateMinutesSchema } from "./time.js";
import type { Dependency } from "./relations.js";

/** Name of the first column that every new project gets. */
export const DEFAULT_COLUMN_NAME = "Aufgaben";
/** The same per language of the owner (J8). */
export const DEFAULT_COLUMN_NAMES: Readonly<Record<Language, string>> = {
  de: DEFAULT_COLUMN_NAME,
  en: "Tasks",
};

/**
 * The columns a new project of the kind "Projekt" starts with (U6, spec 4.4), in
 * their order; the last one is the done column. A list and the inbox have the one column
 * DEFAULT_COLUMN_NAME and no done column.
 */
export const DEFAULT_BOARD_COLUMNS = ["Offen", "In Arbeit", "Erledigt"] as const;
/** The same per language of who creates the project (J8). */
export const BOARD_COLUMNS: Readonly<Record<Language, readonly [string, string, string]>> = {
  de: DEFAULT_BOARD_COLUMNS,
  en: ["To do", "In progress", "Done"],
};

export interface ColumnInfo {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  /**
   * True for the done column of the project (C11, spec 4.4): a card dragged into it is
   * checked off, a task that is checked off moves to its top. At most one column has it.
   */
  readonly done: boolean;
  /**
   * At most so many open cards (C13, spec 4.18): shown, never enforced. Null or missing
   * for none; never on the done column.
   */
  readonly limit?: number | null;
}

/** The progress of a task is set by hand in steps of this many percent (A18). */
export const PROGRESS_STEP = 10;

/**
 * The progress in percent that applies (A18): done is 100; else the value set by hand; else
 * the share of done checklist items, rounded; without a checklist 0.
 */
export function progressOf(task: {
  readonly done: boolean;
  readonly progress: number | null;
  readonly subtaskCount: number;
  readonly subtaskDoneCount: number;
}): number {
  if (task.done) return 100;
  if (task.progress !== null) return task.progress;
  if (task.subtaskCount === 0) return 0;
  return Math.round((task.subtaskDoneCount / task.subtaskCount) * 100);
}

/** Priority in four levels (A6), weakest first. */
export const TASK_PRIORITIES = ["NONE", "LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** Item of a task's checklist (A8). */
export interface SubtaskInfo {
  readonly id: string;
  readonly title: string;
  readonly done: boolean;
  readonly position: number;
  /** What the item takes, in minutes; voluntary (K11). */
  readonly minutes: number | null;
}

/** Names of the label colours in design/tokens.json; every label uses one of them (A9). */
export const LABEL_COLORS: readonly string[] = Object.keys(DESIGN_TOKENS.labels.hell);

/** Coloured keyword. Labels are global: the same list for all projects. */
export interface LabelInfo {
  readonly id: string;
  readonly name: string;
  /** One of LABEL_COLORS. */
  readonly color: string;
}

/** A task as it appears in lists and on cards. */
export interface TaskSummary {
  readonly id: string;
  readonly projectId: string;
  readonly columnId: string;
  readonly title: string;
  readonly done: boolean;
  readonly position: number;
  /** Calendar day the task is due ("YYYY-MM-DD"), or null (A2). */
  readonly dueDate: string | null;
  /** The exact instant (ISO string) when a time of day is set, else null. */
  readonly dueAt: string | null;
  /**
   * The day the work begins ("YYYY-MM-DD"), or null (A3). Never after the day of the due
   * date. The server always sends it; it is optional so that a task built in the browser
   * before (an optimistic copy) stays valid. Missing means none.
   */
  readonly startDate?: string | null;
  /**
   * The day the task must be done by ("YYYY-MM-DD"), or null (A20). Independent of the due
   * date. Optional like `startDate`; missing means none.
   */
  readonly deadline?: string | null;
  /**
   * True for a milestone (C14): an important date of the project, a point in time without a
   * start. Optional like `startDate`; missing means no milestone.
   */
  readonly milestone?: boolean;
  readonly priority: TaskPriority;
  /** The star "Wichtig". */
  readonly starred: boolean;
  /** People responsible for the task (A7), sorted by name. */
  readonly assignees: readonly UserSummary[];
  /** Labels of the task (A9), sorted by name. */
  readonly labels: readonly LabelInfo[];
  /** Checklist progress (A8): how many items there are and how many are done. */
  readonly subtaskCount: number;
  readonly subtaskDoneCount: number;
  /**
   * The progress in percent that applies (A18): 100 when done; else the value set by hand;
   * else the share of done checklist items, rounded; else 0. Optional like `startDate`.
   */
  readonly progress?: number;
  /** True when the progress is set by hand, false when it comes from the checklist. */
  readonly progressSet?: boolean;
  /** The estimate in minutes (A16), or null. */
  readonly estimateMinutes?: number | null;
  /** The minutes spent, from the entries of all people (A16). */
  readonly loggedMinutes?: number;
  /**
   * The values of own fields (A15) by the id of the field: a text, a number, the id of a value
   * of a choice, or a day. Fields without a value are left out.
   */
  readonly fields?: Readonly<Record<string, FieldValue>>;
  /**
   * The other projects the task stands in (A17), as far as the reader sees them; its own
   * project is not among them. Missing means none.
   */
  readonly alsoIn?: readonly PlacementInfo[];
  /** Number of files and links on the task (A10). */
  readonly attachmentCount: number;
  /** The cover picture of the card (C15): the id of its attachment, or null. */
  readonly cover?: { readonly id: string } | null;
  /** Number of comments on the task (A11). */
  readonly commentCount: number;
  /**
   * How the newest approval stands (D13), or null. Optional like `startDate`; missing means
   * none.
   */
  readonly approval?: ApprovalSign | null;
  /** Set while the task is in the archive (A13): done and put aside, off the board. */
  readonly archivedAt: string | null;
  /** True when the task repeats (A5): checking it off creates the next one. */
  readonly recurring: boolean;
  /** The customer that applies: the task's own one, else the project's (C16). */
  readonly customer: CustomerInfo | null;
}

/** A task with everything the task view shows (A1). */
export interface TaskDetails extends TaskSummary {
  /** Markdown. */
  readonly description: string;
  readonly doneAt: string | null;
  /** Null once the account that made it is deleted (I6). */
  readonly creator: UserSummary | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The checklist in order (A8). */
  readonly subtasks: readonly SubtaskInfo[];
  /** Files and links (A10), oldest first. */
  readonly attachments: readonly AttachmentInfo[];
  /** The repetition of the task (A5), or null. */
  readonly recurrence: RecurrenceRule | null;
  /** The task that was created when this one was checked off, while it still exists. */
  readonly nextTask: { readonly id: string; readonly dueDate: string | null } | null;
  /** True when the customer comes from the project. */
  readonly customerInherited: boolean;
  /** True while the project of the task is archived (C5): the task can only be read. */
  readonly projectArchived: boolean;
  /** Name of the task's project, for the path line of the task view. */
  readonly projectName: string;
  /**
   * The requesting user's role at the task: the strongest of its project and the further
   * projects it stands in (A17). Decides whether the view is editable.
   */
  readonly role: ProjectRole;
  /**
   * The role in the task's own project (A17) when it differs from `role`: null without one.
   * The trash, moving and the archive need "Bearbeiten" there. Missing means the same as
   * `role`. Without a role there, `projectId` and `projectName` name the first further project
   * the user sees instead, and `alsoIn` leaves that one out.
   */
  readonly homeRole?: ProjectRole | null;
  /** Whether the requesting user watches the task (D7). */
  readonly watching?: boolean;
  /** Who watches the task (D7), by name. */
  readonly watchers?: readonly UserSummary[];
}

/** The most people who can watch one task (D7). */
export const WATCHERS_MAX = 50;

/** Answer of PUT and DELETE /api/tasks/:id/watch (D7). */
export interface WatchInfo {
  readonly watching: boolean;
  readonly watchers: number;
}

/** Columns and open or done tasks of a project, in display order. */
export interface BoardInfo {
  readonly columns: readonly ColumnInfo[];
  readonly tasks: readonly TaskSummary[];
  /**
   * Predecessors among the tasks of this board (A14), for the lines of the timeline (C12).
   * The server always sends it; optional like the fields of the planning.
   */
  readonly dependencies?: readonly Dependency[];
}

/** The longest title of a task. */
export const TASK_TITLE_MAX = 300;
const titleSchema = z.string().trim().min(1).max(TASK_TITLE_MAX);
const assigneeIdsSchema = z.array(z.uuid()).max(50);
/** The longest description a task may have, in characters. */
export const DESCRIPTION_MAX = 20_000;
const descriptionSchema = z.string().max(DESCRIPTION_MAX);

/** Body of POST /api/projects/:id/tasks. Without a column the task goes into the first one. */
export const createTaskRequestSchema = z.strictObject({
  title: titleSchema,
  description: descriptionSchema.default(""),
  columnId: z.uuid().optional(),
  /** Date and optional time in the user's own time zone. */
  due: dueInputSchema.optional(),
  /** The day the work begins (A3); never after the day of the due date. */
  start: calendarDateSchema.optional(),
  /** The day the task must be done by (A20), independent of the due date. */
  deadline: calendarDateSchema.optional(),
  /** A milestone (C14) has no start. */
  milestone: z.boolean().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  starred: z.boolean().optional(),
  /** The estimate in minutes (A16), e.g. from a template. */
  estimateMinutes: estimateMinutesSchema.optional(),
  assigneeIds: assigneeIdsSchema.optional(),
  /**
   * A key the device makes up for this task (H2). Sent again with the same key, e.g. because
   * the answer got lost, no second task is made: the answer is the first one.
   */
  clientKey: z.uuid().optional(),
});
export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

/** The most projects a task stands in besides its own (A17). */
export const PLACEMENTS_MAX = 5;

/** A further project a task stands in (A17). */
export interface PlacementInfo {
  readonly id: string;
  readonly name: string;
  readonly color: ProjectColor | null;
}

/** Body of POST /api/tasks/:id/projects: the project, and the column there if wanted. */
export const addPlacementRequestSchema = z.strictObject({
  projectId: z.uuid(),
  columnId: z.uuid().optional(),
});
export type AddPlacementRequest = z.infer<typeof addPlacementRequestSchema>;

/** Body of PATCH /api/tasks/:id. Only the given fields change. */
export const updateTaskRequestSchema = z.strictObject({
  title: titleSchema.optional(),
  description: descriptionSchema.optional(),
  done: z.boolean().optional(),
  /** Date and optional time in the user's own time zone; null removes the due date. */
  due: dueInputSchema.nullable().optional(),
  /**
   * The day the work begins (A3), or null to remove it. Never after the day of the due date:
   * a start after it, or a due date before the start, is refused (START_AFTER_DUE).
   */
  start: calendarDateSchema.nullable().optional(),
  /** The day the task must be done by (A20), or null to remove it. */
  deadline: calendarDateSchema.nullable().optional(),
  /**
   * Marks the task as a milestone (C14) or takes the mark away. A milestone has no start:
   * marking it takes the start away, and a start for a milestone is refused.
   */
  milestone: z.boolean().optional(),
  /** The progress in percent, by hand in steps of ten (A18); null: from the checklist. */
  progress: z.number().int().min(0).max(100).multipleOf(PROGRESS_STEP).nullable().optional(),
  /** The estimate in minutes (A16); null takes it away. */
  estimateMinutes: estimateMinutesSchema.nullable().optional(),
  /** Values of own fields of the task's project (A15) by the id of the field; null clears. */
  fields: z
    .record(z.uuid(), fieldValueSchema)
    .refine((values) => Object.keys(values).length <= FIELDS_PER_PROJECT, {
      error: "At most one value per field",
    })
    .optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  starred: z.boolean().optional(),
  /** Replaces the list of responsible people. Each must have access to the project. */
  assigneeIds: assigneeIdsSchema.optional(),
  /** Own customer of the task; null returns to the customer of the project. */
  customerId: z.uuid().nullable().optional(),
  /**
   * Moves the task to another project or list, e.g. out of the inbox (B3). Needs "Bearbeiten"
   * there too. The task goes to the end of the first column; responsible people without access
   * to the new project are taken off.
   */
  projectId: z.uuid().optional(),
  /**
   * Moves the card on the board (C1): into this column of the same project. Without a
   * position it goes to the end of the column.
   */
  columnId: z.uuid().optional(),
  /**
   * The place of the card in its column, counted among the tasks the board shows: 0 is the
   * top. A place past the end means the end. The order is stored on the server and is the same
   * for everybody (spec 4.4).
   */
  position: z.number().int().min(0).max(100_000).optional(),
  /**
   * Sets or removes (null) the repetition (A5). A repeating task needs a due date; taking the
   * due date away takes the repetition away too.
   */
  recurrence: recurrenceRuleSchema.nullable().optional(),
  /**
   * true puts a done task into the archive, false takes it out again (A13). Marking an
   * archived task as not done takes it out as well.
   */
  archived: z.boolean().optional(),
  /** Replaces the labels of the task. */
  labelIds: z.array(z.uuid()).max(50).optional(),
});
export type UpdateTaskRequest = z.infer<typeof updateTaskRequestSchema>;

/**
 * Body of POST /api/tasks/:id/undo-done: takes a check-off of a moment ago back (V52, G5). The
 * place the card had before: its column and its stored position there (TaskSummary.position
 * as it was before the check-off).
 */
export const undoDoneRequestSchema = z.strictObject({
  columnId: z.uuid(),
  position: z.number().int().min(0).max(1_000_000),
});
export type UndoDoneRequest = z.infer<typeof undoDoneRequestSchema>;

const subtaskTitleSchema = z.string().trim().min(1).max(300);

/** The most minutes a checklist item may take (K11). */
export const SUBTASK_MINUTES_MAX = 600;
/** Minutes of a checklist item, set by hand or by "Schreddern" (K11). */
export const subtaskMinutesSchema = z.number().int().min(1).max(SUBTASK_MINUTES_MAX);

/** Body of POST /api/tasks/:id/subtasks. */
export const createSubtaskRequestSchema = z.strictObject({
  title: subtaskTitleSchema,
  /** Ticked already: an item that comes back after "Rückgängig" (V52). */
  done: z.boolean().optional(),
  /**
   * The place in the checklist, 0 is the top; the items from there move down by one. Without
   * it the item goes to the end. Used when a removed item comes back (V52).
   */
  position: z.number().int().min(0).max(10_000).optional(),
  /** What the item takes; also when an item with minutes comes back (V52). */
  minutes: subtaskMinutesSchema.nullable().optional(),
});
export type CreateSubtaskRequest = z.infer<typeof createSubtaskRequestSchema>;

/** Body of PATCH /api/subtasks/:id. */
export const updateSubtaskRequestSchema = z.strictObject({
  title: subtaskTitleSchema.optional(),
  done: z.boolean().optional(),
  /** null removes the minutes. */
  minutes: subtaskMinutesSchema.nullable().optional(),
});
export type UpdateSubtaskRequest = z.infer<typeof updateSubtaskRequestSchema>;

const labelNameSchema = z.string().trim().min(1).max(40);
const labelColorSchema = z
  .string()
  .refine((value) => LABEL_COLORS.includes(value), { error: "unknown label colour" });

/** Body of POST /api/labels. */
export const createLabelRequestSchema = z.strictObject({
  name: labelNameSchema,
  color: labelColorSchema,
});
export type CreateLabelRequest = z.infer<typeof createLabelRequestSchema>;

/** Body of PATCH /api/labels/:id. */
export const updateLabelRequestSchema = z.strictObject({
  name: labelNameSchema.optional(),
  color: labelColorSchema.optional(),
});
export type UpdateLabelRequest = z.infer<typeof updateLabelRequestSchema>;

/** Days a task stays in the trash before it is deleted for good (spec 3). */
export const TRASH_DAYS = 30;

/** A task in the trash of its project (A13). */
export interface TrashedTask {
  readonly id: string;
  readonly title: string;
  readonly deletedAt: string;
  /** When the task is deleted for good unless somebody restores it. */
  readonly purgeAt: string;
}

/** Answer of POST /api/projects/:id/archive-done. */
export interface ArchiveDoneResult {
  /** Number of tasks that went into the archive. */
  readonly count: number;
}

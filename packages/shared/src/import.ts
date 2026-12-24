import { z } from "zod";

import { ATTACHMENT_NAME_MAX, isWebAddress, LINK_URL_MAX } from "./attachments.js";
import { columnLimitSchema, COLUMNS_PER_PROJECT } from "./columns.js";
import { COMMENT_MAX } from "./comments.js";
import { calendarDateSchema, timeOfDaySchema } from "./due.js";
import {
  PROJECT_COPY_MAX_TASKS,
  PROJECT_VISIBILITIES,
  projectColorSchema,
  projectNameSchema,
} from "./projects.js";
import { DESCRIPTION_MAX, LABEL_COLORS, TASK_PRIORITIES } from "./tasks.js";

/**
 * Import of a project (F3, spec 4.13): a Planner export (.xlsx) or a Trello board
 * (.json) becomes a plan, which the preview shows and the import turns into a new project.
 * Microsoft To Do has no export yet; the readers are built so that a third source can join.
 */
export const IMPORT_SOURCES = ["planner", "trello"] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** A file is at most this large; nginx and the API take as much as an attachment. */
export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;
/** Tasks of one import, as for the copy of a project. */
export const IMPORT_MAX_TASKS = PROJECT_COPY_MAX_TASKS;
/** Columns from the file; the import adds "Erledigt" as the last one. */
export const IMPORT_MAX_COLUMNS = COLUMNS_PER_PROJECT - 1;

/** The limits of Hakerl a text of a file is cut to, with "…" at the end. */
export const IMPORT_TEXT_LIMITS = {
  projectName: 120,
  columnName: 60,
  title: 300,
  description: DESCRIPTION_MAX,
  subtask: 300,
  label: 40,
  comment: COMMENT_MAX,
  linkTitle: ATTACHMENT_NAME_MAX,
  personName: 200,
} as const;
/** At most so many of these a task brings along; more are left out with a note. */
export const IMPORT_PER_TASK = {
  subtasks: 100,
  labels: 20,
  people: 50,
  comments: 200,
  links: 50,
} as const;

/** What was left out or changed on the way, to show in the preview. */
export const IMPORT_NOTES = [
  /** Planner: a repeating task comes as a single one. */
  "RECURRENCE_DROPPED",
  /** Trello: a limit of a list beyond 1 to 99 is not taken over (C13). */
  "LIMIT_DROPPED",
  /** Trello: a background other than blue, green, orange or purple is no colour (C15). */
  "COLOR_DROPPED",
  /** Trello: archived cards and lists are not taken over. */
  "ARCHIVED_DROPPED",
  /** A text was longer than Hakerl allows and was cut. */
  "TEXT_SHORTENED",
  /** More checklist items, labels, people, comments or links than a task takes. */
  "ITEMS_DROPPED",
  /** Trello: an attachment that is a file comes as a link at most; one without http(s) not. */
  "ATTACHMENTS_AS_LINKS",
  /** A row or card without a title. */
  "UNTITLED_SKIPPED",
  /** A date that could not be read. */
  "DATE_UNREADABLE",
  /** A start after the due date was left out. */
  "START_AFTER_DUE",
] as const;
export type ImportNoteCode = (typeof IMPORT_NOTES)[number];

export interface ImportNote {
  readonly code: ImportNoteCode;
  /** How often it happened. */
  readonly count: number;
}

const personSchema = z.strictObject({
  name: z.string().max(IMPORT_TEXT_LIMITS.personName).nullable(),
  email: z.string().max(320).nullable(),
});
export type ImportPerson = z.infer<typeof personSchema>;

const labelSchema = z.strictObject({
  name: z.string().min(1).max(IMPORT_TEXT_LIMITS.label),
  color: z.string().refine((value) => LABEL_COLORS.includes(value)),
});
export type ImportLabel = z.infer<typeof labelSchema>;

export const importTaskSchema = z.strictObject({
  title: z.string().min(1).max(IMPORT_TEXT_LIMITS.title),
  description: z.string().max(IMPORT_TEXT_LIMITS.description),
  /** Index into the columns of the plan. */
  column: z
    .number()
    .int()
    .min(0)
    .max(IMPORT_MAX_COLUMNS - 1),
  done: z.boolean(),
  due: z.strictObject({ date: calendarDateSchema, time: timeOfDaySchema.nullable() }).nullable(),
  start: calendarDateSchema.nullable(),
  priority: z.enum(TASK_PRIORITIES),
  starred: z.boolean(),
  labels: z.array(labelSchema).max(IMPORT_PER_TASK.labels),
  people: z.array(personSchema).max(IMPORT_PER_TASK.people),
  subtasks: z
    .array(
      z.strictObject({
        title: z.string().min(1).max(IMPORT_TEXT_LIMITS.subtask),
        done: z.boolean(),
      }),
    )
    .max(IMPORT_PER_TASK.subtasks),
  comments: z
    .array(
      z.strictObject({
        author: z.string().max(IMPORT_TEXT_LIMITS.personName),
        /** ISO 8601. */
        at: z.string(),
        text: z.string().min(1).max(IMPORT_TEXT_LIMITS.comment),
      }),
    )
    .max(IMPORT_PER_TASK.comments),
  links: z
    .array(
      z.strictObject({
        url: z.string().max(LINK_URL_MAX).refine(isWebAddress),
        title: z.string().max(IMPORT_TEXT_LIMITS.linkTitle).nullable(),
      }),
    )
    .max(IMPORT_PER_TASK.links),
});
export type ImportTask = z.infer<typeof importTaskSchema>;

/** What a file holds, in the terms of Hakerl. */
export const importPlanSchema = z.strictObject({
  source: z.enum(IMPORT_SOURCES),
  name: projectNameSchema,
  columns: z
    .array(z.string().min(1).max(IMPORT_TEXT_LIMITS.columnName))
    .min(1)
    .max(IMPORT_MAX_COLUMNS),
  /** The limit of open cards of each column (C13), in the order of the columns; Trello only. */
  columnLimits: z.array(columnLimitSchema).max(IMPORT_MAX_COLUMNS).optional(),
  /** The colour of the project (C15); Trello only. */
  color: projectColorSchema.nullable().optional(),
  tasks: z.array(importTaskSchema).max(IMPORT_MAX_TASKS),
  notes: z.array(z.strictObject({ code: z.enum(IMPORT_NOTES), count: z.number().int().min(1) })),
});
export type ImportPlan = z.infer<typeof importPlanSchema>;

/** Why a file cannot be imported; the API answers with the code IMPORT_REFUSED and this. */
export const IMPORT_REFUSALS = [
  "FILE_UNREADABLE",
  "NOT_PLANNER",
  "NOT_TRELLO",
  "TOO_LARGE",
  "TOO_MANY_TASKS",
  "TOO_MANY_COLUMNS",
  "NO_TASKS",
  /** The file did not come as application/octet-stream. */
  "WRONG_TYPE",
] as const;
export type ImportRefusal = (typeof IMPORT_REFUSALS)[number];

/**
 * Cuts a text to a limit, with "…" as its last character, and says whether it did. Counted
 * as the limits of the schemas count (UTF-16 units), never splitting a character in two.
 */
export function cutText(value: string, limit: number): { text: string; cut: boolean } {
  if (value.length <= limit) return { text: value, cut: false };
  let end = limit - 1;
  const last = value.charCodeAt(end - 1);
  // The first half of a surrogate pair stays with its second half: both go.
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: `${value.slice(0, end).trimEnd()}…`, cut: true };
}

/** The query of POST /api/import/preview and POST /api/import; the file is the body. */
export const importQuerySchema = z.object({
  source: z.enum(IMPORT_SOURCES),
  /** The name of the file, for a plan that names no project. */
  file: z.string().trim().max(255).optional(),
  /** The name of the new project; without it the name the file gives. */
  name: projectNameSchema.optional(),
  /** Who sees the new project: also decides who can be made responsible. */
  visibility: z.enum(PROJECT_VISIBILITIES).default("PRIVATE"),
});
export type ImportQuery = z.input<typeof importQuerySchema>;

/** What an import would bring, before anything is made. */
export interface ImportPreview {
  readonly source: ImportSource;
  readonly name: string;
  /** The columns from the file; "Erledigt" comes as the last one. */
  readonly columns: readonly string[];
  readonly counts: {
    readonly tasks: number;
    readonly done: number;
    readonly subtasks: number;
    readonly comments: number;
    readonly links: number;
  };
  readonly labels: { readonly reused: readonly string[]; readonly created: readonly string[] };
  readonly people: {
    /** Made responsible: found, and with access to the new project. */
    readonly assigned: readonly string[];
    /** Found, but without access to the new project: not made responsible. */
    readonly noAccess: readonly string[];
    /** Not found as an active account, or not clearly one. */
    readonly unknown: readonly string[];
  };
  readonly notes: readonly ImportNote[];
}

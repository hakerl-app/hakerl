import { z } from "zod";

import {
  AUTOMATION_ACTIONS_MAX,
  AUTOMATION_COMMENT_MAX,
  AUTOMATION_DUE_DAYS_MAX,
  BUTTON_NAME_MAX,
  BUTTONS_PER_PROJECT,
  RULE_ACTIONS_MAX,
  RULE_NAME_MAX,
  RULES_PER_PROJECT,
  templateTimeTriggers,
} from "./automation.js";
import { columnLimitSchema, COLUMNS_PER_PROJECT } from "./columns.js";
import { calendarDateSchema, timeOfDaySchema } from "./due.js";
import type { UserSummary } from "./directory.js";
import {
  PROJECT_COPY_MAX_TASKS,
  PROJECT_VISIBILITIES,
  projectColorSchema,
  projectNameSchema,
} from "./projects.js";
import { DESCRIPTION_MAX, SUBTASK_MINUTES_MAX, TASK_PRIORITIES } from "./tasks.js";
import {
  FIELD_KINDS,
  FIELD_NAME_MAX,
  FIELD_OPTIONS_MAX,
  FIELD_TEXT_MAX,
  FIELDS_PER_PROJECT,
} from "./fields.js";
import { estimateMinutesSchema } from "./time.js";

// Templates (E1, E2): a task or a whole project kept as a pattern, to start new ones from.
// - A template is made from a task or project the user can read, and belongs to that user.
// - "Privat": only its owner sees it. "Team": every user sees and uses it; only the owner
//   renames it, changes who sees it or deletes it.
// - Days are relative: in a task template, days from the day it is used; in a project
//   template, days from the start date chosen when it is used. The earliest day of the
//   original is day 0.
// - Responsible people, comments, files, reminders and repetitions are not part of it.

export const TEMPLATE_VISIBILITIES = PROJECT_VISIBILITIES;
export type TemplateVisibility = (typeof TEMPLATE_VISIBILITIES)[number];

/** Most templates of each kind one user can own. */
export const TEMPLATES_PER_USER = 100;

/** A day relative to the day a template is used: 0 is that day, 7 a week later. */
const offsetSchema = z.number().int().min(-3650).max(3650);

const templateSubtaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  minutes: z.number().int().min(1).max(SUBTASK_MINUTES_MAX).nullable(),
});

/** What a template keeps of one task. */
export const templateTaskSchema = z.strictObject({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(DESCRIPTION_MAX),
  priority: z.enum(TASK_PRIORITIES),
  /** Labels that are gone when the template is used are left out. */
  labelIds: z.array(z.uuid()).max(50),
  subtasks: z.array(templateSubtaskSchema).max(200),
  /** The due day as an offset, with the time of day it had, or none. */
  due: z.strictObject({ day: offsetSchema, time: timeOfDaySchema.nullable() }).nullable(),
  /** The start day as an offset; never after the due day. */
  start: offsetSchema.nullable(),
  /** The day of the hard deadline (A20) as an offset; templates from before 1.14.0 have none. */
  deadline: offsetSchema.nullable().optional(),
  milestone: z.boolean(),
  /** The estimate in minutes (A16); templates from before 1.8.0 have none. */
  estimateMinutes: estimateMinutesSchema.nullable().optional(),
});
export type TemplateTask = z.infer<typeof templateTaskSchema>;

/** The content of a task template (E1). */
export const taskTemplateContentSchema = templateTaskSchema;
export type TaskTemplateContent = TemplateTask;

/**
 * An action of a button or rule in a project template (E3, E4): a column by its place among the
 * columns. Without "Person zuweisen": a template knows no people.
 */
export const templateActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ADD_LABEL"), labelId: z.uuid() }),
  z.strictObject({ kind: z.literal("REMOVE_LABEL"), labelId: z.uuid() }),
  z.strictObject({ kind: z.literal("SET_PRIORITY"), priority: z.enum(TASK_PRIORITIES) }),
  z.strictObject({ kind: z.literal("MOVE_TO_COLUMN"), column: z.number().int().min(0) }),
  z.strictObject({
    kind: z.literal("SET_DUE"),
    days: z.number().int().min(0).max(AUTOMATION_DUE_DAYS_MAX),
  }),
  z.strictObject({ kind: z.literal("CHECK_OFF") }),
  z.strictObject({
    kind: z.literal("COMMENT"),
    body: z.string().trim().min(1).max(AUTOMATION_COMMENT_MAX),
  }),
]);
export type TemplateAction = z.infer<typeof templateActionSchema>;

/** What sets a rule of a project template off (E3): no particular person, a column by place. */
export const templateTriggerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("TASK_CREATED") }),
  z.strictObject({ kind: z.literal("LABEL_ADDED"), labelId: z.uuid() }),
  z.strictObject({ kind: z.literal("ASSIGNED"), userId: z.null() }),
  z.strictObject({ kind: z.literal("MOVED_TO_COLUMN"), column: z.number().int().min(0) }),
  z.strictObject({ kind: z.literal("CHECKED_OFF") }),
  z.strictObject({ kind: z.literal("PRIORITY_SET"), priority: z.enum(TASK_PRIORITIES) }),
  ...templateTimeTriggers,
]);
export type TemplateTrigger = z.infer<typeof templateTriggerSchema>;

/** The places of columns an action or trigger of a template names. */
const columnsNamed = (entry: TemplateAction | TemplateTrigger): number[] =>
  "column" in entry && entry.column !== null ? [entry.column] : [];

/** The content of a project template (E2). */
export const projectTemplateContentSchema = z
  .strictObject({
    kind: z.enum(["PROJECT", "LIST"]),
    /** The columns in their order; the done column (C11) is marked. */
    columns: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(60),
          done: z.boolean(),
          /** At most so many open cards (C13); templates saved before 1.7.0 have none. */
          limit: columnLimitSchema.optional(),
        }),
      )
      .min(1)
      .max(COLUMNS_PER_PROJECT),
    /** An archived customer is left out when the template is used. */
    customerId: z.uuid().nullable(),
    /** The colour of the project (C15); templates saved before 1.7.0 have none. */
    color: projectColorSchema.nullable().optional(),
    /** Own fields (A15) in their order; templates saved before 1.8.0 have none. */
    fields: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(FIELD_NAME_MAX),
          kind: z.enum(FIELD_KINDS),
          options: z
            .array(
              z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(FIELD_NAME_MAX) }),
            )
            .max(FIELD_OPTIONS_MAX),
        }),
      )
      .max(FIELDS_PER_PROJECT)
      .optional(),
    /** The tasks, each in a column given by its place among the columns. */
    tasks: z
      .array(
        templateTaskSchema.extend({
          column: z.number().int().min(0),
          /** Values of own fields (A15), each by the place of its field among the fields. */
          values: z
            .array(
              z.strictObject({
                field: z.number().int().min(0),
                value: z.union([z.string().max(FIELD_TEXT_MAX), z.number()]),
              }),
            )
            .max(FIELDS_PER_PROJECT)
            .optional(),
        }),
      )
      .max(PROJECT_COPY_MAX_TASKS),
    /** Predecessors between the tasks (A14), by their place among the tasks. */
    dependencies: z.array(
      z.strictObject({ from: z.number().int().min(0), to: z.number().int().min(0) }),
    ),
    /** Buttons (E4) in their order; templates saved before 1.9.0 have none. */
    buttons: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(BUTTON_NAME_MAX),
          steps: z.array(templateActionSchema).min(1).max(AUTOMATION_ACTIONS_MAX),
        }),
      )
      .max(BUTTONS_PER_PROJECT)
      .optional(),
    /** Rules (E3) in their order, switched on or off; templates saved before 1.9.0 have none. */
    rules: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(RULE_NAME_MAX),
          trigger: templateTriggerSchema,
          actions: z.array(templateActionSchema).min(1).max(RULE_ACTIONS_MAX),
          enabled: z.boolean(),
        }),
      )
      .max(RULES_PER_PROJECT)
      .optional(),
  })
  .refine(
    (content) =>
      content.tasks.every((task) => task.column < content.columns.length) &&
      // A limit (C13) belongs to a column of a board for open cards: not to the done column,
      // not to the one column of a list.
      content.columns.every(
        (column) =>
          column.limit === undefined ||
          column.limit === null ||
          (!column.done && content.kind === "PROJECT"),
      ) &&
      content.dependencies.every(
        (entry) =>
          entry.from !== entry.to &&
          entry.from < content.tasks.length &&
          entry.to < content.tasks.length,
      ) &&
      !hasCycle(content.dependencies) &&
      // Buttons and rules name only columns the template has.
      [
        ...(content.buttons ?? []).flatMap((button) => button.steps),
        ...(content.rules ?? []).flatMap((rule) => [rule.trigger, ...rule.actions]),
      ]
        .flatMap(columnsNamed)
        .every((column) => column < content.columns.length),
    { error: "Columns or dependencies do not fit the tasks" },
  );
export type ProjectTemplateContent = z.infer<typeof projectTemplateContentSchema>;

/** Whether predecessors close a circle: then no task of the circle could ever start. */
export function hasCycle(dependencies: readonly { from: number; to: number }[]): boolean {
  const next = new Map<number, number[]>();
  for (const { from, to } of dependencies) next.set(from, [...(next.get(from) ?? []), to]);
  const state = new Map<number, "open" | "done">();
  const visit = (node: number): boolean => {
    if (state.get(node) === "done") return false;
    if (state.get(node) === "open") return true;
    state.set(node, "open");
    for (const after of next.get(node) ?? []) if (visit(after)) return true;
    state.set(node, "done");
    return false;
  };
  return [...next.keys()].some((node) => visit(node));
}

/** The longest name of a template. */
export const TEMPLATE_NAME_MAX = 100;
const templateNameSchema = z.string().trim().min(1).max(TEMPLATE_NAME_MAX);

interface TemplateBase {
  readonly id: string;
  readonly name: string;
  readonly visibility: TemplateVisibility;
  readonly owner: UserSummary;
  /** The requesting user owns it: may rename, share and delete it. */
  readonly mine: boolean;
  readonly createdAt: string;
}

/** A task template as the list shows it. */
export interface TaskTemplateInfo extends TemplateBase {
  readonly content: TaskTemplateContent;
}

/** A project template as the list shows it: what it holds, not every task. */
export interface ProjectTemplateInfo extends TemplateBase {
  readonly kind: "PROJECT" | "LIST";
  readonly columns: readonly string[];
  readonly taskCount: number;
  readonly milestoneCount: number;
  /** Days from the start date to the last day of a task, or 0. */
  readonly days: number;
}

/** Body of POST /api/task-templates: the task a template is made from. */
export const createTaskTemplateRequestSchema = z.strictObject({
  taskId: z.uuid(),
  name: templateNameSchema,
  visibility: z.enum(TEMPLATE_VISIBILITIES).default("PRIVATE"),
});
export type CreateTaskTemplateRequest = z.input<typeof createTaskTemplateRequestSchema>;

/** Body of POST /api/project-templates: the project or list a template is made from. */
export const createProjectTemplateRequestSchema = z.strictObject({
  projectId: z.uuid(),
  name: templateNameSchema,
  visibility: z.enum(TEMPLATE_VISIBILITIES).default("PRIVATE"),
});
export type CreateProjectTemplateRequest = z.input<typeof createProjectTemplateRequestSchema>;

/** Body of PATCH /api/task-templates/:id and /api/project-templates/:id. Owner only. */
export const updateTemplateRequestSchema = z.strictObject({
  name: templateNameSchema.optional(),
  visibility: z.enum(TEMPLATE_VISIBILITIES).optional(),
});
export type UpdateTemplateRequest = z.infer<typeof updateTemplateRequestSchema>;

/** Body of POST /api/task-templates/:id/apply: a new task in this project from the template. */
export const applyTaskTemplateRequestSchema = z.strictObject({
  projectId: z.uuid(),
  /** A title of its own instead of the one of the template. */
  title: z.string().trim().min(1).max(300).optional(),
  /** Without a column the task goes where a new task goes. */
  columnId: z.uuid().optional(),
});
export type ApplyTaskTemplateRequest = z.infer<typeof applyTaskTemplateRequestSchema>;

/** Body of POST /api/project-templates/:id/apply: a new project from the template. */
export const applyProjectTemplateRequestSchema = z.strictObject({
  name: projectNameSchema,
  /** Day 0 of the template. */
  start: calendarDateSchema,
  visibility: z.enum(PROJECT_VISIBILITIES).default("PRIVATE"),
});
export type ApplyProjectTemplateRequest = z.input<typeof applyProjectTemplateRequestSchema>;

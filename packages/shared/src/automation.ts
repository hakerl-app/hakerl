import { z } from "zod";

import { calendarDateSchema, dueInputSchema } from "./due.js";
import { DESCRIPTION_MAX, TASK_PRIORITIES, TASK_TITLE_MAX, type TaskDetails } from "./tasks.js";

// Actions that buttons (E4) and rules (E3) carry out on a task (spec 4.20). Both use
// the same fixed list; every action does what the person who sets it off could do by hand,
// never more.

/** The kinds of action, in the order the settings offer them. */
export const AUTOMATION_ACTION_KINDS = [
  "ASSIGN",
  "ADD_LABEL",
  "REMOVE_LABEL",
  "SET_PRIORITY",
  "MOVE_TO_COLUMN",
  "SET_DUE",
  "CHECK_OFF",
  "COMMENT",
] as const;
export type AutomationActionKind = (typeof AUTOMATION_ACTION_KINDS)[number];

/** The furthest a due date may be set ahead, in days from today. */
export const AUTOMATION_DUE_DAYS_MAX = 365;
/** The longest comment an action writes. */
export const AUTOMATION_COMMENT_MAX = 2000;
/** The most actions of one list (the steps of a button). */
export const AUTOMATION_ACTIONS_MAX = 5;

/** One action with what it needs. */
export const automationActionSchema = z.discriminatedUnion("kind", [
  /** Makes this person responsible as well; the others stay. */
  z.strictObject({ kind: z.literal("ASSIGN"), userId: z.uuid() }),
  z.strictObject({ kind: z.literal("ADD_LABEL"), labelId: z.uuid() }),
  z.strictObject({ kind: z.literal("REMOVE_LABEL"), labelId: z.uuid() }),
  z.strictObject({ kind: z.literal("SET_PRIORITY"), priority: z.enum(TASK_PRIORITIES) }),
  /** Into this column of the project the button or rule belongs to. */
  z.strictObject({ kind: z.literal("MOVE_TO_COLUMN"), columnId: z.uuid() }),
  /** Due so many days after today, in the time zone of who sets it off; no time of day. */
  z.strictObject({
    kind: z.literal("SET_DUE"),
    days: z.number().int().min(0).max(AUTOMATION_DUE_DAYS_MAX),
  }),
  z.strictObject({ kind: z.literal("CHECK_OFF") }),
  /** A comment in the name of who sets it off; it mentions nobody. */
  z.strictObject({
    kind: z.literal("COMMENT"),
    body: z.string().trim().min(1).max(AUTOMATION_COMMENT_MAX),
  }),
]);
export type AutomationAction = z.infer<typeof automationActionSchema>;

/** A list of actions: at least one, at most `max`. */
export const automationActionsSchema = (max: number) =>
  z.array(automationActionSchema).min(1).max(max);

/**
 * Why an action was left out. The rest of the list is carried out all the same.
 * - ASSIGNEE_WITHOUT_ACCESS: the person has no access to a project of the task (any more).
 * - UNKNOWN_LABEL: the label was deleted.
 * - COLUMN_GONE: the column was deleted.
 * - NOT_ON_BOARD: the task does not stand on the board of that project (any more), or the
 *   person who sets it off does not see that board.
 * - START_AFTER_DUE: the new due date would lie before the start of the task.
 * - DONE_COLUMN: the task is checked off in the same breath; it goes to the done column.
 */
export const AUTOMATION_SKIP_REASONS = [
  "ASSIGNEE_WITHOUT_ACCESS",
  "UNKNOWN_LABEL",
  "COLUMN_GONE",
  "NOT_ON_BOARD",
  "START_AFTER_DUE",
  "DONE_COLUMN",
] as const;
export type AutomationSkipReason = (typeof AUTOMATION_SKIP_REASONS)[number];

/** What came of one action, in the order of the list. */
export interface AutomationActionResult {
  readonly kind: AutomationActionKind;
  /** Null when it was carried out (also when there was nothing left to change). */
  readonly skipped: AutomationSkipReason | null;
}

// Buttons (E4, spec 4.20): steps of a project that run on one of its tasks with one
// click, with a way back.

/** The most buttons of one project. */
export const BUTTONS_PER_PROJECT = 10;
export const BUTTON_NAME_MAX = 40;

/** A button of a project, as the settings and the task show it. */
export interface ProjectButtonInfo {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  /** One to five actions, in their order. */
  readonly steps: readonly AutomationAction[];
}

const buttonNameSchema = z.string().trim().min(1).max(BUTTON_NAME_MAX);

/** Body of POST /api/projects/:id/buttons. */
export const createButtonRequestSchema = z.strictObject({
  name: buttonNameSchema,
  steps: automationActionsSchema(AUTOMATION_ACTIONS_MAX),
});
export type CreateButtonRequest = z.infer<typeof createButtonRequestSchema>;

/** Body of PATCH /api/buttons/:id. */
export const updateButtonRequestSchema = z.strictObject({
  name: buttonNameSchema.optional(),
  steps: automationActionsSchema(AUTOMATION_ACTIONS_MAX).optional(),
});
export type UpdateButtonRequest = z.infer<typeof updateButtonRequestSchema>;

/** Body of PUT /api/projects/:id/buttons/order: every button of the project, each once. */
export const buttonOrderRequestSchema = z.strictObject({
  ids: z.array(z.uuid()).max(BUTTONS_PER_PROJECT),
});
export type ButtonOrderRequest = z.infer<typeof buttonOrderRequestSchema>;

/**
 * The way back of a button: what its steps changed, as it was before. Only what they changed
 * is named; what somebody else changed meanwhile stays. Sent back as it came with
 * POST /api/tasks/:id/buttons/undo.
 */
export const buttonUndoSchema = z.strictObject({
  /** The project of the button: the board whose card goes back to its place. */
  projectId: z.uuid(),
  /** Done before; present when the steps checked the task off or opened it again. */
  done: z.boolean().optional(),
  /** The column and stored place of the card on that board before, when it moved. */
  place: z
    .strictObject({
      columnId: z.uuid(),
      position: z.number().int().min(0).max(1_000_000),
    })
    .optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  /** Day and time on the clock of who pressed the button, or none. */
  due: dueInputSchema.nullable().optional(),
  assigneeIds: z.array(z.uuid()).max(50).optional(),
  labelIds: z.array(z.uuid()).max(50).optional(),
  /** The comments the steps wrote: they go again. */
  commentIds: z.array(z.uuid()).max(AUTOMATION_ACTIONS_MAX),
});
export type ButtonUndo = z.infer<typeof buttonUndoSchema>;

/** The answer of POST /api/tasks/:id/buttons/:buttonId/run. */
export interface ButtonRunResult {
  /** The task after the steps, as the user reads it. */
  readonly task: TaskDetails;
  /** What came of each step, in their order. */
  readonly results: readonly AutomationActionResult[];
  /** Null when the steps changed nothing. */
  readonly undo: ButtonUndo | null;
}

// Rules (E3, spec 4.20): "Wenn … dann …" of a project. A rule runs a moment after the
// change that sets it off, as the person who made that change, never with more rights.

/** The triggers, in the order the settings offer them. */
export const RULE_TRIGGER_KINDS = [
  "TASK_CREATED",
  "LABEL_ADDED",
  "ASSIGNED",
  "MOVED_TO_COLUMN",
  "CHECKED_OFF",
  "PRIORITY_SET",
  "BEFORE_DATE",
  "UNCHANGED",
  "WEEKLY",
] as const;
export type RuleTriggerKind = (typeof RULE_TRIGGER_KINDS)[number];

/** The dates a rule can run ahead of: the due date and the hard deadline (A20). */
export const RULE_DATES = ["DUE", "DEADLINE"] as const;
export type RuleDate = (typeof RULE_DATES)[number];
/** The most days a rule runs ahead of a date. */
export const RULE_DAYS_BEFORE_MAX = 30;
/** The most days a task may rest before a rule takes it up. */
export const RULE_DAYS_UNCHANGED_MAX = 90;

const beforeDateSchema = z.strictObject({
  kind: z.literal("BEFORE_DATE"),
  date: z.enum(RULE_DATES),
  days: z.number().int().min(0).max(RULE_DAYS_BEFORE_MAX),
});
const daysUnchangedSchema = z.number().int().min(1).max(RULE_DAYS_UNCHANGED_MAX);
/** 1 for Monday to 7 for Sunday, as in the recurrence of a task. */
const ruleWeekdaySchema = z.number().int().min(1).max(7);

/** The triggers by time (E6) as a template keeps them: a column by its place. */
export const templateTimeTriggers = [
  beforeDateSchema,
  z.strictObject({
    kind: z.literal("UNCHANGED"),
    days: daysUnchangedSchema,
    column: z.number().int().min(0).nullable(),
  }),
  z.strictObject({
    kind: z.literal("WEEKLY"),
    weekday: ruleWeekdaySchema,
    column: z.number().int().min(0).nullable(),
  }),
] as const;

/**
 * What sets a rule off: a change of a task of the rule's project, done by somebody, or the
 * time (E6): a look at the open tasks of the project once a day.
 */
export const ruleTriggerSchema = z.discriminatedUnion("kind", [
  /** A task is made in the project, by hand or through the form. */
  z.strictObject({ kind: z.literal("TASK_CREATED") }),
  z.strictObject({ kind: z.literal("LABEL_ADDED"), labelId: z.uuid() }),
  /** This person becomes responsible; null for anybody. */
  z.strictObject({ kind: z.literal("ASSIGNED"), userId: z.uuid().nullable() }),
  /** The card goes into this column of the board (not by a check-off: see CHECKED_OFF). */
  z.strictObject({ kind: z.literal("MOVED_TO_COLUMN"), columnId: z.uuid() }),
  z.strictObject({ kind: z.literal("CHECKED_OFF") }),
  z.strictObject({ kind: z.literal("PRIORITY_SET"), priority: z.enum(TASK_PRIORITIES) }),
  /** So many days before the date of a task, up to that day, never after it. */
  beforeDateSchema,
  /** Nobody has changed or commented the task for so many days; null for every column. */
  z.strictObject({
    kind: z.literal("UNCHANGED"),
    days: daysUnchangedSchema,
    columnId: z.uuid().nullable(),
  }),
  /** On this day of every week, for all open tasks; null for every column. */
  z.strictObject({
    kind: z.literal("WEEKLY"),
    weekday: ruleWeekdaySchema,
    columnId: z.uuid().nullable(),
  }),
]);
export type RuleTrigger = z.infer<typeof ruleTriggerSchema>;

/** The triggers by time (E6): the others are set off by a change. */
export const RULE_TIME_TRIGGERS = ["BEFORE_DATE", "UNCHANGED", "WEEKLY"] as const;
export type RuleTimeTrigger = Extract<RuleTrigger, { kind: (typeof RULE_TIME_TRIGGERS)[number] }>;

export function isTimeTrigger(trigger: RuleTrigger): trigger is RuleTimeTrigger {
  return (RULE_TIME_TRIGGERS as readonly string[]).includes(trigger.kind);
}

/** The most tasks a rule by time takes up on one day. */
export const RULE_TASKS_PER_DAY = 200;
/** The hour of the day, on the clocks of who saved the rule, from which it is looked at. */
export const RULE_CHECK_HOUR = 6;

/** The most rules of one project. */
export const RULES_PER_PROJECT = 20;
/** The most actions of one rule. */
export const RULE_ACTIONS_MAX = 3;
export const RULE_NAME_MAX = 60;

/** A chain of rules ends after this depth: a rule set off by hand is depth 1. */
export const RULE_CHAIN_DEPTH = 3;
/** The brake: at most this many runs of rules per task and minute. */
export const RULE_RUNS_PER_MINUTE = 30;

/**
 * Why a rule did not do all it says, the last time it ran: an action left out, the person
 * whose change set it off may not edit in the rule's project (any more), or the brake held it
 * (more than RULE_RUNS_PER_MINUTE runs at one task within a minute), or a rule by time found
 * more than RULE_TASKS_PER_DAY tasks and left some.
 */
export const RULE_ERROR_REASONS = [
  ...AUTOMATION_SKIP_REASONS,
  "NO_RIGHT",
  "TOO_OFTEN",
  "TOO_MANY",
] as const;
export type RuleErrorReason = (typeof RULE_ERROR_REASONS)[number];

export interface RuleLastError {
  /** The action that was left out; null when the whole rule could not run. */
  readonly kind: AutomationActionKind | null;
  readonly reason: RuleErrorReason;
  readonly at: string;
}

/** A rule of a project, as the settings show it. */
export interface ProjectRuleInfo {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly trigger: RuleTrigger;
  /** One to three actions, in their order. */
  readonly actions: readonly AutomationAction[];
  readonly enabled: boolean;
  readonly lastError: RuleLastError | null;
}

const ruleNameSchema = z.string().trim().min(1).max(RULE_NAME_MAX);

/** Body of POST /api/projects/:id/rules. */
export const createRuleRequestSchema = z.strictObject({
  name: ruleNameSchema,
  trigger: ruleTriggerSchema,
  actions: automationActionsSchema(RULE_ACTIONS_MAX),
  enabled: z.boolean().optional(),
});
export type CreateRuleRequest = z.infer<typeof createRuleRequestSchema>;

/** Body of PATCH /api/rules/:id: also switches the rule on and off. */
export const updateRuleRequestSchema = z.strictObject({
  name: ruleNameSchema.optional(),
  trigger: ruleTriggerSchema.optional(),
  actions: automationActionsSchema(RULE_ACTIONS_MAX).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateRuleRequest = z.infer<typeof updateRuleRequestSchema>;

/**
 * Whether one of the actions makes the trigger hold right away (label X set → set label X): such
 * a rule would only set itself off again, and is refused (RULE_LOOP).
 */
export function ruleFeedsItself(
  trigger: RuleTrigger,
  actions: readonly AutomationAction[],
): boolean {
  return actions.some((action) => {
    switch (trigger.kind) {
      case "TASK_CREATED":
        return false;
      case "LABEL_ADDED":
        return action.kind === "ADD_LABEL" && action.labelId === trigger.labelId;
      case "ASSIGNED":
        return (
          action.kind === "ASSIGN" && (trigger.userId === null || action.userId === trigger.userId)
        );
      case "MOVED_TO_COLUMN":
        return action.kind === "MOVE_TO_COLUMN" && action.columnId === trigger.columnId;
      case "CHECKED_OFF":
        return action.kind === "CHECK_OFF";
      case "PRIORITY_SET":
        return action.kind === "SET_PRIORITY" && action.priority === trigger.priority;
      case "BEFORE_DATE":
        // The new due date would lie within the days again: every day anew.
        return trigger.date === "DUE" && action.kind === "SET_DUE" && action.days <= trigger.days;
      case "UNCHANGED":
      case "WEEKLY":
        return false;
    }
  });
}

// The form of a project (E5): an internal request form. Anybody signed in fills it in, also
// without access to the project; it never names the project.

export const FORM_TITLE_MAX = 80;
export const FORM_INTRO_MAX = 500;
/** Labels every request gets. */
export const FORM_LABELS_MAX = 10;
/** The secret part of the address /forms/:token: random, URL-safe. */
export const FORM_TOKEN_LENGTH = 32;
export const FORM_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
/** Requests of one person within a minute, over all forms. */
export const FORM_REQUESTS_PER_MINUTE = 5;
/** Requests through one form within a day (24 hours). */
export const FORM_REQUESTS_PER_DAY = 50;

/** The form of a project as its settings show it (GET /api/projects/:id/form). */
export interface ProjectFormInfo {
  readonly enabled: boolean;
  /** The secret part of the address; null until the form is saved for the first time. */
  readonly token: string | null;
  readonly title: string;
  readonly intro: string;
  /** Whether it asks for a description and for a due date; the title is always asked. */
  readonly askDescription: boolean;
  readonly askDue: boolean;
  /** Who gets every request; null for the owner of the project. */
  readonly assigneeId: string | null;
  /** The column of new requests; null for the first open column. */
  readonly columnId: string | null;
  readonly labelIds: readonly string[];
}

/** Body of PUT /api/projects/:id/form: the whole form. */
export const saveFormRequestSchema = z.strictObject({
  enabled: z.boolean(),
  title: z.string().trim().min(1).max(FORM_TITLE_MAX),
  intro: z.string().trim().max(FORM_INTRO_MAX),
  askDescription: z.boolean(),
  askDue: z.boolean(),
  assigneeId: z.uuid().nullable(),
  columnId: z.uuid().nullable(),
  labelIds: z
    .array(z.uuid())
    .max(FORM_LABELS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, { error: "names a label twice" }),
});
export type SaveFormRequest = z.infer<typeof saveFormRequestSchema>;

/** What somebody who fills the form in sees of it (GET /api/forms/:token): nothing else. */
export interface FormView {
  readonly title: string;
  readonly intro: string;
  readonly askDescription: boolean;
  readonly askDue: boolean;
}

/**
 * Body of POST /api/forms/:token. A description or due date the form does not ask for is left
 * out.
 */
export const formRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(TASK_TITLE_MAX),
  description: z.string().max(DESCRIPTION_MAX).optional(),
  /** A day, without a time. */
  due: calendarDateSchema.optional(),
});
export type FormRequest = z.infer<typeof formRequestSchema>;

/** The answer to a request: only what was sent, never the project. */
export interface FormRequestDone {
  readonly title: string;
  readonly createdAt: string;
}

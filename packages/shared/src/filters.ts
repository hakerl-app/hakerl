import { z } from "zod";

import { addDays } from "./calendar.js";
import { dateInZone, type PlanFields, planDay, planState, planToday } from "./due.js";
import { FIELD_OPTIONS_MAX, FIELDS_PER_PROJECT } from "./fields.js";
import { TASK_PRIORITIES, type TaskPriority, type TaskSummary } from "./tasks.js";

// Filtering tasks (C3) and keeping a filter under a name (B7). The board filters the tasks it
// already holds; the server applies the same rules to a saved filter over all projects. The
// favorites of the sidebar (G6) are projects pinned by one user.

/** Stands for "nobody", "no label", "no customer" in a filter. */
export const NONE = "none";

export const DUE_FILTERS = ["overdue", "today", "week", NONE] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

/**
 * A condition on an own field of the project (A15): "set" for tasks with a value, NONE for
 * tasks without one, or a list for a choice: tasks with one of these values; NONE in the list
 * also lets tasks without a value through.
 */
export type FieldCondition = "set" | typeof NONE | readonly string[];

export interface TaskFilter {
  /** Id of a responsible person, or NONE for tasks nobody is responsible for. */
  readonly person: string | null;
  /** Id of a label, or NONE for tasks without labels. */
  readonly label: string | null;
  readonly priority: TaskPriority | null;
  /** overdue, due today, due within the next seven days (today included), or without a date. */
  readonly due: DueFilter | null;
  /** Id of a customer, or NONE for tasks without one. */
  readonly customer: string | null;
  /**
   * Conditions on own fields (A15) by the id of the field; every one must hold. Only a filter
   * of one project has them. Missing means none.
   */
  readonly fields?: Readonly<Record<string, FieldCondition>> | undefined;
}

/** A filter that lets every task through. */
export const NO_FILTER: TaskFilter = {
  person: null,
  label: null,
  priority: null,
  due: null,
  customer: null,
};

/** The parts of a filter, in the order the interface shows them. */
export const FILTER_KEYS = ["person", "label", "priority", "due", "customer"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export const GROUPINGS = ["column", "person", "label", "priority", "due", "customer"] as const;
/** Grouping by a choice among the own fields of the project (A15): "field:" and its id. */
export type FieldGrouping = `field:${string}`;
export type Grouping = (typeof GROUPINGS)[number] | FieldGrouping;

const FIELD_GROUPING = /^field:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isFieldGrouping = (grouping: string): grouping is FieldGrouping =>
  FIELD_GROUPING.test(grouping);
export const fieldGrouping = (fieldId: string): FieldGrouping => `field:${fieldId}`;
/** The id of the field a grouping goes by. */
export const groupingFieldId = (grouping: FieldGrouping): string => grouping.slice("field:".length);

/** A grouping as the server takes it: a fixed one, or by a field of the project. */
export const groupingSchema = z.union([
  z.enum(GROUPINGS),
  z.custom<FieldGrouping>(
    (value) => typeof value === "string" && isFieldGrouping(value),
    "Unknown grouping",
  ),
]);

/** The looks of the tasks of a project (C1, C2, C6, C7). */
export const PROJECT_VIEWS = ["board", "list", "table", "calendar"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

/** The parts of the filter that are on. */
export function activeFilters(filter: TaskFilter): FilterKey[] {
  return FILTER_KEYS.filter((key) => filter[key] !== null);
}

/** The ids of the own fields the filter has a condition on (A15). */
export function fieldFilters(filter: TaskFilter): string[] {
  return Object.keys(filter.fields ?? {});
}

export function isFiltering(filter: TaskFilter): boolean {
  return activeFilters(filter).length > 0 || fieldFilters(filter).length > 0;
}

/** What the filter looks at in a task. */
export type FilterFields = PlanFields &
  Pick<TaskSummary, "assignees" | "labels" | "priority" | "customer" | "fields">;

/** True when the value of an own field at a task meets the condition (A15). */
export function meetsField(value: string | number | undefined, condition: FieldCondition): boolean {
  if (condition === "set") return value !== undefined;
  if (condition === NONE) return value === undefined;
  return value === undefined ? condition.includes(NONE) : condition.includes(String(value));
}

/** Which of the due filters a task falls under; a task can be in "today" and "week" at once. */
export function dueBuckets(task: PlanFields, now: Date, timeZone: string): DueFilter[] {
  const state = planState(task, now, timeZone);
  if (state === "none") return [NONE];
  if (state === "overdue") {
    // Overdue by the hour on the due day itself: still a task of today and of this week, as
    // in the fixed view "Heute". The grouped list shows it once, under "overdue".
    return planToday(task, now, timeZone) ? ["overdue", "today", "week"] : ["overdue"];
  }
  if (state === "done") return [];
  const day = planDay(task, timeZone) ?? "";
  const today = planToday(task, now, timeZone);
  const withinWeek = today || day < addDays(dateInZone(now, timeZone), 7);
  return [...(today ? (["today"] as const) : []), ...(withinWeek ? (["week"] as const) : [])];
}

/** True when a task passes every part of the filter. */
export function matches(
  task: FilterFields,
  filter: TaskFilter,
  now: Date,
  timeZone: string,
): boolean {
  if (filter.person !== null) {
    const hit =
      filter.person === NONE
        ? task.assignees.length === 0
        : task.assignees.some((person) => person.id === filter.person);
    if (!hit) return false;
  }
  if (filter.label !== null) {
    const hit =
      filter.label === NONE
        ? task.labels.length === 0
        : task.labels.some((label) => label.id === filter.label);
    if (!hit) return false;
  }
  if (filter.priority !== null && task.priority !== filter.priority) return false;
  if (filter.due !== null && !dueBuckets(task, now, timeZone).includes(filter.due)) return false;
  if (filter.customer !== null) {
    const hit =
      filter.customer === NONE ? task.customer === null : task.customer?.id === filter.customer;
    if (!hit) return false;
  }
  for (const [fieldId, condition] of Object.entries(filter.fields ?? {})) {
    if (!meetsField(task.fields?.[fieldId], condition)) return false;
  }
  return true;
}

const idOrNone = z
  .union([z.uuid(), z.literal(NONE)])
  .nullable()
  .default(null);

/** A condition on an own field: "set", NONE, or values of a choice (with NONE if wanted). */
export const fieldConditionSchema = z.union([
  z.literal("set"),
  z.literal(NONE),
  z
    .array(z.union([z.uuid(), z.literal(NONE)]))
    .min(1)
    .max(FIELD_OPTIONS_MAX + 1)
    .refine((values) => new Set(values).size === values.length, {
      error: "A value stands twice",
    })
    .readonly(),
]);

/** A filter as the server keeps it; a part left out is off. */
export const taskFilterSchema = z.strictObject({
  person: idOrNone,
  label: idOrNone,
  priority: z.enum(TASK_PRIORITIES).nullable().default(null),
  due: z.enum(DUE_FILTERS).nullable().default(null),
  customer: idOrNone,
  fields: z
    .record(z.uuid(), fieldConditionSchema)
    .refine((fields) => Object.keys(fields).length <= FIELDS_PER_PROJECT, {
      error: `At most ${String(FIELDS_PER_PROJECT)} fields`,
    })
    .optional(),
});

/** A filter a user saved under a name (B7). Nobody else sees it. */
export interface SavedFilterInfo {
  readonly id: string;
  readonly name: string;
  /** The project the filter belongs to, or null for all projects the user can see. */
  readonly projectId: string | null;
  /** Name of that project; null without a project, or when the user does not see it any more. */
  readonly projectName: string | null;
  readonly filter: TaskFilter;
  /** How the tasks are grouped; "column" means the plain order. */
  readonly grouping: Grouping;
  /** The look the project opens in; null for its usual look, and always null without a project. */
  readonly view: ProjectView | null;
  /** Shown under "Favoriten" in the sidebar (G6). */
  readonly pinned: boolean;
}

/** Most saved filters one user can have. */
export const SAVED_FILTERS_PER_USER = 50;

const savedFilterNameSchema = z.string().trim().min(1).max(60);

export const createSavedFilterRequestSchema = z.strictObject({
  name: savedFilterNameSchema,
  projectId: z.uuid().nullable().default(null),
  filter: taskFilterSchema,
  grouping: groupingSchema.default("column"),
  view: z.enum(PROJECT_VIEWS).nullable().default(null),
  pinned: z.boolean().default(false),
});
export type CreateSavedFilterRequest = z.input<typeof createSavedFilterRequestSchema>;

export const updateSavedFilterRequestSchema = z.strictObject({
  name: savedFilterNameSchema.optional(),
  filter: taskFilterSchema.optional(),
  grouping: groupingSchema.optional(),
  view: z.enum(PROJECT_VIEWS).nullable().optional(),
  pinned: z.boolean().optional(),
  /** New place among the user's filters, 0 = first. A place past the end means the end. */
  position: z.number().int().min(0).max(SAVED_FILTERS_PER_USER).optional(),
});
export type UpdateSavedFilterRequest = z.input<typeof updateSavedFilterRequestSchema>;

/** The projects and lists one user pinned to the sidebar (G6), in the order of pinning. */
export interface FavoritesInfo {
  readonly projectIds: readonly string[];
}

/** Most projects one user can pin. */
export const FAVORITES_PER_USER = 50;

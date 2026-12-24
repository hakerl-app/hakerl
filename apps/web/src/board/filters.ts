import {
  activeFilters,
  DUE_FILTERS,
  dueBuckets,
  FIELD_OPTIONS_MAX,
  type FieldCondition,
  fieldFilters,
  FIELDS_PER_PROJECT,
  fieldGrouping,
  type FieldGrouping,
  type FilterKey,
  type Grouping,
  groupingFieldId,
  GROUPINGS,
  isFieldGrouping,
  NONE,
  type ProjectFieldInfo,
  TASK_PRIORITIES,
  type TaskFilter,
  type TaskSummary,
} from "@hakerl/shared";
import type { TFunction } from "i18next";

// Filtering and grouping the tasks of a project (C3): by person, label, priority, due date
// and customer. Everything here works on the tasks the board already holds; the choice lives
// in the address of the page, so it survives a reload and can be passed on. The filter itself
// and its rules come from packages/shared, where the server uses them for saved filters (B7).

export {
  activeFilters,
  DUE_FILTERS,
  type DueFilter,
  type FieldCondition,
  fieldFilters,
  fieldGrouping,
  type FieldGrouping,
  FILTER_KEYS,
  type FilterKey,
  type Grouping,
  groupingFieldId,
  GROUPINGS,
  isFieldGrouping,
  isFiltering,
  matches,
  NONE,
  type TaskFilter,
} from "@hakerl/shared";

/** Names of the parameters in the address. German, like the texts of the interface. */
const PARAMS = {
  person: "person",
  label: "label",
  priority: "prio",
  due: "faellig",
  customer: "kunde",
  group: "gruppe",
} as const;

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | null =>
  values.find((entry) => entry === value) ?? null;

/** A condition on an own field in the address (A15): "feld-" and the id of the field. */
const FIELD_PARAM = /^feld-([0-9a-f-]{36})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** "mit": with a value; "ohne": without one; else the ids of values of a choice. */
const WITH = "mit";
const WITHOUT = "ohne";

function readCondition(text: string): FieldCondition | null {
  if (text === WITH) return "set";
  if (text === WITHOUT) return NONE;
  const values = [
    ...new Set(text.split(",").map((part) => (part === WITHOUT ? NONE : part.toLowerCase()))),
  ].filter((part) => part === NONE || UUID.test(part));
  return values.length > 0 ? values.slice(0, FIELD_OPTIONS_MAX + 1) : null;
}

function conditionText(condition: FieldCondition): string {
  if (condition === "set") return WITH;
  if (condition === NONE) return WITHOUT;
  return condition.map((value) => (value === NONE ? WITHOUT : value)).join(",");
}

export function readFilter(params: URLSearchParams): TaskFilter {
  const fields: Record<string, FieldCondition> = {};
  for (const [name, text] of params) {
    const id = FIELD_PARAM.exec(name)?.[1];
    const condition = id === undefined ? null : readCondition(text);
    if (id === undefined || condition === null) continue;
    if (Object.keys(fields).length >= FIELDS_PER_PROJECT) break;
    fields[id] = condition;
  }
  return {
    person: params.get(PARAMS.person),
    label: params.get(PARAMS.label),
    priority: oneOf(TASK_PRIORITIES, params.get(PARAMS.priority)),
    due: oneOf(DUE_FILTERS, params.get(PARAMS.due)),
    customer: params.get(PARAMS.customer),
    ...(Object.keys(fields).length > 0 ? { fields } : {}),
  };
}

/** How many parts of the filter are on, own fields (A15) included. */
export function filterCount(filter: TaskFilter): number {
  return activeFilters(filter).length + fieldFilters(filter).length;
}

/** The address parameters with the condition on one own field changed; null takes it out. */
export function withFieldCondition(
  params: URLSearchParams,
  fieldId: string,
  condition: FieldCondition | null,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (condition === null || (Array.isArray(condition) && condition.length === 0)) {
    next.delete(`feld-${fieldId}`);
  } else {
    next.set(`feld-${fieldId}`, conditionText(condition));
  }
  return next;
}

/** A grouping by a field in the address: "feld-" and the id of the field. */
const FIELD_GROUP = /^feld-([0-9a-f-]{36})$/;

export function readGrouping(params: URLSearchParams): Grouping {
  const value = params.get(PARAMS.group);
  const field = FIELD_GROUP.exec(value ?? "")?.[1];
  if (field !== undefined && isFieldGrouping(fieldGrouping(field))) return fieldGrouping(field);
  return oneOf(GROUPINGS, value) ?? "column";
}

/**
 * The grouping that applies: one by a field only while the project has that field and it is a
 * choice (A15); a field that is gone, or not yet loaded, leaves the plain order.
 */
export function usableGrouping(grouping: Grouping, fields: readonly ProjectFieldInfo[]): Grouping {
  if (!isFieldGrouping(grouping)) return grouping;
  const id = groupingFieldId(grouping);
  return fields.some((field) => field.id === id && field.kind === "CHOICE") ? grouping : "column";
}

/** The address parameters with one choice changed; null or the default takes it out. */
export function withChoice(
  params: URLSearchParams,
  key: keyof typeof PARAMS,
  value: string | null,
): URLSearchParams {
  const next = new URLSearchParams(params);
  if (value === null || value === "" || (key === "group" && value === "column")) {
    next.delete(PARAMS[key]);
  } else if (key === "group" && isFieldGrouping(value)) {
    next.set(PARAMS[key], `feld-${groupingFieldId(value)}`);
  } else {
    next.set(PARAMS[key], value);
  }
  return next;
}

const FILTER_KEYS_IN_ADDRESS = ["person", "label", "priority", "due", "customer"] as const;

/** The address parameters without any filter; the grouping and everything else stays. */
export function withoutFilters(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of FILTER_KEYS_IN_ADDRESS) next.delete(PARAMS[key]);
  for (const name of [...next.keys()]) {
    if (FIELD_PARAM.test(name)) next.delete(name);
  }
  return next;
}

/** What the filters offer: the people, labels and customers that occur in the tasks, by name. */
export function choicesOf(tasks: readonly TaskSummary[]) {
  const byName = <T extends { id: string; name: string }>(entries: Iterable<T>): T[] =>
    [...new Map([...entries].map((entry) => [entry.id, entry])).values()].sort((a, b) =>
      a.name.localeCompare(b.name, "de"),
    );
  return {
    people: byName(tasks.flatMap((task) => task.assignees)),
    labels: byName(tasks.flatMap((task) => task.labels)),
    customers: byName(tasks.flatMap((task) => (task.customer ? [task.customer] : []))),
  };
}

/** A section of the grouped list. */
export interface TaskGroup {
  /** Stable key: an id, a priority, a due bucket, or NONE. */
  readonly key: string;
  /** The name to show when it comes from the data (person, label, customer); else null. */
  readonly name: string | null;
  readonly tasks: readonly TaskSummary[];
}

/** Order of the due sections. "later" holds what is due after the next seven days. */
export const DUE_GROUPS = ["overdue", "today", "week", "later", NONE, "done"] as const;

/**
 * Splits tasks into sections by person, label, priority, due date or customer (C3). A task
 * with several people or labels stands in each of their sections. Named sections come by
 * name, the section "none" last; the order of the tasks inside a section is the one given.
 */
export function groupTasks(
  tasks: readonly TaskSummary[],
  grouping: Exclude<Grouping, "column">,
  now: Date,
  timeZone: string,
  fields: readonly ProjectFieldInfo[] = [],
): TaskGroup[] {
  if (isFieldGrouping(grouping)) return groupByField(tasks, grouping, fields);
  const groups = new Map<string, { name: string | null; tasks: TaskSummary[] }>();
  const add = (key: string, name: string | null, task: TaskSummary) => {
    const group = groups.get(key) ?? { name, tasks: [] };
    group.tasks.push(task);
    groups.set(key, group);
  };
  for (const task of tasks) {
    switch (grouping) {
      case "person":
        if (task.assignees.length === 0) add(NONE, null, task);
        for (const person of task.assignees) add(person.id, person.name, task);
        break;
      case "label":
        if (task.labels.length === 0) add(NONE, null, task);
        for (const label of task.labels) add(label.id, label.name, task);
        break;
      case "priority":
        add(task.priority, null, task);
        break;
      case "customer":
        add(task.customer?.id ?? NONE, task.customer?.name ?? null, task);
        break;
      case "due": {
        // What is done is not due any more, with or without a date.
        const buckets = dueBuckets(task, now, timeZone);
        const key = task.done
          ? "done"
          : (buckets.find((bucket) => bucket !== "week") ?? buckets[0] ?? "later");
        add(key, null, task);
        break;
      }
    }
  }
  const fixed: readonly string[] =
    grouping === "priority" ? [...TASK_PRIORITIES].reverse() : grouping === "due" ? DUE_GROUPS : [];
  return [...groups.entries()]
    .map(([key, group]) => ({ key, name: group.name, tasks: group.tasks }))
    .sort((a, b) => {
      if (fixed.length > 0) return fixed.indexOf(a.key) - fixed.indexOf(b.key);
      if (a.key === NONE || b.key === NONE) return a.key === NONE ? (b.key === NONE ? 0 : 1) : -1;
      return (a.name ?? "").localeCompare(b.name ?? "", "de");
    });
}

/**
 * Sections by a choice among the own fields (A15): one per value in the order of the values,
 * tasks without a value last. Values no task has get no section.
 */
function groupByField(
  tasks: readonly TaskSummary[],
  grouping: FieldGrouping,
  fields: readonly ProjectFieldInfo[],
): TaskGroup[] {
  const id = groupingFieldId(grouping);
  const options = fields.find((field) => field.id === id)?.options ?? [];
  const groups = [
    ...options.map((option) => ({ key: option.id, name: option.name, tasks: [] as TaskSummary[] })),
    { key: NONE, name: null, tasks: [] as TaskSummary[] },
  ];
  for (const task of tasks) {
    const value = task.fields?.[id];
    const group = groups.find((entry) => entry.key === value) ?? groups[groups.length - 1];
    group?.tasks.push(task);
  }
  return groups.filter((group) => group.tasks.length > 0);
}

/** The name of a feature the tasks can be filtered by. */
export const FILTER_FEATURE = {
  person: "board.filter.person",
  label: "board.filter.label",
  priority: "board.filter.priority",
  due: "board.filter.due",
  customer: "board.filter.customer",
} as const;

/** What a filter is set to, in words: the name of the person, the label, the customer. */
export function filterValueText(
  key: FilterKey,
  filter: TaskFilter,
  tasks: readonly TaskSummary[],
  t: TFunction,
): string {
  const { people, labels, customers } = choicesOf(tasks);
  const named = (
    value: string | null,
    known: readonly { id: string; name: string }[],
    none: string,
  ): string => {
    if (value === NONE) return none;
    return known.find((entry) => entry.id === value)?.name ?? t("board.filter.gone");
  };
  if (key === "person") return named(filter.person, people, t("board.group.nobody"));
  if (key === "label") return named(filter.label, labels, t("board.group.noLabel"));
  if (key === "customer") return named(filter.customer, customers, t("board.group.noCustomer"));
  if (key === "priority") return filter.priority ? t(`tasks.priority.${filter.priority}`) : "";
  return filter.due ? t(`board.dueGroup.${filter.due}`) : "";
}

/**
 * A condition on an own field in words (A15): "Phase: Planung oder Bau", "Stunden: mit Wert".
 * A field that was deleted meanwhile says so.
 */
export function fieldFilterText(
  fieldId: string,
  condition: FieldCondition,
  fields: readonly ProjectFieldInfo[],
  t: TFunction,
  language: string,
): string {
  const field = fields.find((entry) => entry.id === fieldId);
  if (!field) return t("board.filter.fieldGone");
  let value: string;
  if (condition === "set") value = t("board.filter.withValue");
  else if (condition === NONE) value = t("board.filter.withoutValue");
  else {
    const names = condition.map((id) =>
      id === NONE
        ? t("board.filter.withoutValue")
        : (field.options.find((option) => option.id === id)?.name ?? t("board.filter.gone")),
    );
    value = new Intl.ListFormat(language, { type: "disjunction" }).format(names);
  }
  return t("board.filter.chip", { feature: field.name, value });
}

/** A filter in words (B9): "Person: Anna Kern", "Priorität: Hoch"; empty without a filter. */
export function filterInWords(
  filter: TaskFilter,
  tasks: readonly TaskSummary[],
  t: TFunction,
  fields: readonly ProjectFieldInfo[] = [],
  language = "de",
): string[] {
  return [
    ...activeFilters(filter).map((key) =>
      t("board.filter.chip", {
        feature: t(FILTER_FEATURE[key]),
        value: filterValueText(key, filter, tasks, t),
      }),
    ),
    ...fieldFilters(filter).map((id) =>
      fieldFilterText(id, filter.fields?.[id] ?? "set", fields, t, language),
    ),
  ];
}

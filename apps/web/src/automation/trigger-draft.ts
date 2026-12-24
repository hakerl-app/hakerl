import {
  RULE_DAYS_BEFORE_MAX,
  RULE_DAYS_UNCHANGED_MAX,
  type RuleDate,
  type RuleTrigger,
  type RuleTriggerKind,
  type TaskPriority,
} from "@hakerl/shared";

/** The value of "Person zugewiesen" that stands for anybody. */
export const ANYBODY = "ANYBODY";
/** The value of a trigger by time (E6) that stands for every column. */
export const ANY_COLUMN = "ANY_COLUMN";

/**
 * The "Wenn" of a rule while it is edited: its kind and its one value as text (a label, a
 * person or ANYBODY, a column or ANY_COLUMN, a priority, a date). "Aufgabe angelegt" and
 * "Abgehakt" have none. The triggers by time (E6) also have a number as typed: the days, or
 * the weekday from 1 for Monday to 7 for Sunday.
 */
export interface TriggerDraft {
  kind: RuleTriggerKind;
  value: string;
  number?: string;
}

const START: Partial<Record<RuleTriggerKind, Omit<TriggerDraft, "kind">>> = {
  ASSIGNED: { value: ANYBODY },
  PRIORITY_SET: { value: "HIGH" },
  BEFORE_DATE: { value: "DUE", number: "1" },
  UNCHANGED: { value: ANY_COLUMN, number: "14" },
  WEEKLY: { value: ANY_COLUMN, number: "1" },
};

export const newTrigger = (kind: RuleTriggerKind = "LABEL_ADDED"): TriggerDraft => ({
  kind,
  value: "",
  ...START[kind],
});

/** A stored trigger as a draft. */
export function triggerDraftOf(trigger: RuleTrigger): TriggerDraft {
  switch (trigger.kind) {
    case "TASK_CREATED":
    case "CHECKED_OFF":
      return { kind: trigger.kind, value: "" };
    case "LABEL_ADDED":
      return { kind: trigger.kind, value: trigger.labelId };
    case "ASSIGNED":
      return { kind: trigger.kind, value: trigger.userId ?? ANYBODY };
    case "MOVED_TO_COLUMN":
      return { kind: trigger.kind, value: trigger.columnId };
    case "PRIORITY_SET":
      return { kind: trigger.kind, value: trigger.priority };
    case "BEFORE_DATE":
      return { kind: trigger.kind, value: trigger.date, number: String(trigger.days) };
    case "UNCHANGED":
      return {
        kind: trigger.kind,
        value: trigger.columnId ?? ANY_COLUMN,
        number: String(trigger.days),
      };
    case "WEEKLY":
      return {
        kind: trigger.kind,
        value: trigger.columnId ?? ANY_COLUMN,
        number: String(trigger.weekday),
      };
  }
}

/** A whole number within the limits, or null. */
function within(text: string | undefined, min: number, max: number): number | null {
  const value = text?.trim() ?? "";
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/** The limits of the days of a trigger by time; null for a trigger without days. */
export function daysLimit(kind: RuleTriggerKind): { min: number; max: number } | null {
  if (kind === "BEFORE_DATE") return { min: 0, max: RULE_DAYS_BEFORE_MAX };
  if (kind === "UNCHANGED") return { min: 1, max: RULE_DAYS_UNCHANGED_MAX };
  return null;
}

/** A draft as a trigger to store, or null while it lacks its value or its days are no number. */
export function triggerOf(draft: TriggerDraft): RuleTrigger | null {
  switch (draft.kind) {
    case "TASK_CREATED":
    case "CHECKED_OFF":
      return { kind: draft.kind };
    default:
      break;
  }
  if (draft.value === "") return null;
  const columnId = draft.value === ANY_COLUMN ? null : draft.value;
  const limit = daysLimit(draft.kind);
  const days = limit ? within(draft.number, limit.min, limit.max) : null;
  switch (draft.kind) {
    case "LABEL_ADDED":
      return { kind: "LABEL_ADDED", labelId: draft.value };
    case "ASSIGNED":
      return { kind: "ASSIGNED", userId: draft.value === ANYBODY ? null : draft.value };
    case "MOVED_TO_COLUMN":
      return { kind: "MOVED_TO_COLUMN", columnId: draft.value };
    case "PRIORITY_SET":
      return { kind: "PRIORITY_SET", priority: draft.value as TaskPriority };
    case "BEFORE_DATE":
      return days === null ? null : { kind: "BEFORE_DATE", date: draft.value as RuleDate, days };
    case "UNCHANGED":
      return days === null ? null : { kind: "UNCHANGED", days, columnId };
    case "WEEKLY": {
      const weekday = within(draft.number, 1, 7);
      return weekday === null ? null : { kind: "WEEKLY", weekday, columnId };
    }
  }
}

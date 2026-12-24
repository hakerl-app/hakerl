import {
  AUTOMATION_DUE_DAYS_MAX,
  type AutomationAction,
  type AutomationActionKind,
  type TaskPriority,
} from "@hakerl/shared";

/**
 * A step while it is edited: its kind and its one value as text (a person, a label, a column,
 * a priority, a number of days or a comment). A check-off has none.
 */
export interface StepDraft {
  kind: AutomationActionKind;
  value: string;
}

/** The value a new step of this kind starts with. */
function startValue(kind: AutomationActionKind): string {
  if (kind === "SET_PRIORITY") return "HIGH";
  if (kind === "SET_DUE") return "0";
  return "";
}

export const newStep = (kind: AutomationActionKind = "ASSIGN"): StepDraft => ({
  kind,
  value: startValue(kind),
});

/** A stored step as a draft. */
export function draftOf(step: AutomationAction): StepDraft {
  switch (step.kind) {
    case "ASSIGN":
      return { kind: step.kind, value: step.userId };
    case "ADD_LABEL":
    case "REMOVE_LABEL":
      return { kind: step.kind, value: step.labelId };
    case "SET_PRIORITY":
      return { kind: step.kind, value: step.priority };
    case "MOVE_TO_COLUMN":
      return { kind: step.kind, value: step.columnId };
    case "SET_DUE":
      return { kind: step.kind, value: String(step.days) };
    case "CHECK_OFF":
      return { kind: step.kind, value: "" };
    case "COMMENT":
      return { kind: step.kind, value: step.body };
  }
}

/** A draft as a step to store, or why it cannot be one yet. */
export function actionOf(
  draft: StepDraft,
): { action: AutomationAction } | { problem: "missing" | "days" } {
  const value = draft.value.trim();
  switch (draft.kind) {
    case "CHECK_OFF":
      return { action: { kind: "CHECK_OFF" } };
    case "SET_DUE": {
      if (!/^\d+$/.test(value)) return { problem: value === "" ? "missing" : "days" };
      const days = Number(value);
      return days > AUTOMATION_DUE_DAYS_MAX
        ? { problem: "days" }
        : { action: { kind: "SET_DUE", days } };
    }
    default:
      break;
  }
  if (value === "") return { problem: "missing" };
  switch (draft.kind) {
    case "ASSIGN":
      return { action: { kind: "ASSIGN", userId: value } };
    case "ADD_LABEL":
      return { action: { kind: "ADD_LABEL", labelId: value } };
    case "REMOVE_LABEL":
      return { action: { kind: "REMOVE_LABEL", labelId: value } };
    case "SET_PRIORITY":
      return { action: { kind: "SET_PRIORITY", priority: value as TaskPriority } };
    case "MOVE_TO_COLUMN":
      return { action: { kind: "MOVE_TO_COLUMN", columnId: value } };
    case "COMMENT":
      return { action: { kind: "COMMENT", body: value } };
  }
}

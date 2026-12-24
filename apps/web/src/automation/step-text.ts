import type { AutomationAction, AutomationSkipReason } from "@hakerl/shared";
import type { TFunction } from "i18next";

/** The names a step refers to; null when the thing is gone or the reader does not see it. */
export interface StepNames {
  person: (id: string) => string | null;
  label: (id: string) => string | null;
  column: (id: string) => string | null;
}

/** The longest piece of a comment a step shows. */
const COMMENT_SHOWN = 40;

/**
 * One step of a button or a rule in words (E3, E4): "Anna Kern zuweisen", "Label „Dringend“
 * setzen", "In 3 Tagen fällig". Something that is gone is named as such.
 */
export function describeStep(t: TFunction, step: AutomationAction, names: StepNames): string {
  switch (step.kind) {
    case "ASSIGN": {
      const name = names.person(step.userId);
      return name === null
        ? t("automation.step.assignGone")
        : t("automation.step.assign", { name });
    }
    case "ADD_LABEL":
    case "REMOVE_LABEL": {
      const name = names.label(step.labelId);
      const adds = step.kind === "ADD_LABEL";
      if (name === null) {
        return t(adds ? "automation.step.addLabelGone" : "automation.step.removeLabelGone");
      }
      return t(adds ? "automation.step.addLabel" : "automation.step.removeLabel", { name });
    }
    case "SET_PRIORITY":
      return t("automation.step.priority", { value: t(`tasks.priority.${step.priority}`) });
    case "MOVE_TO_COLUMN": {
      const name = names.column(step.columnId);
      return name === null ? t("automation.step.moveGone") : t("automation.step.move", { name });
    }
    case "SET_DUE":
      if (step.days === 0) return t("automation.step.dueToday");
      if (step.days === 1) return t("automation.step.dueTomorrow");
      return t("automation.step.dueIn", { count: step.days });
    case "CHECK_OFF":
      return t("automation.step.checkOff");
    case "COMMENT": {
      const body = step.body.replace(/\s+/g, " ").trim();
      const shown =
        body.length > COMMENT_SHOWN ? `${body.slice(0, COMMENT_SHOWN - 1).trimEnd()}…` : body;
      return t("automation.step.comment", { text: shown });
    }
  }
}

/** All steps in words, one after the other: "Anna Kern zuweisen · Abhaken". */
export function describeSteps(
  t: TFunction,
  steps: readonly AutomationAction[],
  names: StepNames,
): string {
  return steps.map((step) => describeStep(t, step, names)).join(" · ");
}

/** Why a step was left out, as one sentence. */
export function skipText(t: TFunction, reason: AutomationSkipReason): string {
  return t(`automation.skip.${reason}`);
}

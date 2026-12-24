import {
  isTimeTrigger,
  type ProjectRuleInfo,
  RULE_TASKS_PER_DAY,
  type RuleLastError,
  type RuleTrigger,
} from "@hakerl/shared";
import type { TFunction } from "i18next";

import { weekdayName } from "@/tasks/recurrence-text";

import { describeSteps, type StepNames } from "./step-text";

/**
 * The "Wenn" of a rule in words (E3): "Wenn das Label „Dringend“ gesetzt wird". Something that
 * is gone is named as such.
 */
export function describeTrigger(
  t: TFunction,
  trigger: RuleTrigger,
  names: StepNames,
  locale: string,
): string {
  // The column of a trigger by time (E6), as the end of the sentence.
  const place = (columnId: string | null) => {
    if (columnId === null) return "";
    const name = names.column(columnId);
    return ` ${name === null ? t("rules.when.inColumnGone") : t("rules.when.inColumn", { name })}`;
  };
  switch (trigger.kind) {
    case "TASK_CREATED":
      return t("rules.when.created");
    case "LABEL_ADDED": {
      const name = names.label(trigger.labelId);
      return name === null ? t("rules.when.labelGone") : t("rules.when.label", { name });
    }
    case "ASSIGNED": {
      if (trigger.userId === null) return t("rules.when.anybody");
      const name = names.person(trigger.userId);
      return name === null ? t("rules.when.personGone") : t("rules.when.person", { name });
    }
    case "MOVED_TO_COLUMN": {
      const name = names.column(trigger.columnId);
      return name === null ? t("rules.when.columnGone") : t("rules.when.column", { name });
    }
    case "CHECKED_OFF":
      return t("rules.when.checkedOff");
    case "PRIORITY_SET":
      return t("rules.when.priority", { value: t(`tasks.priority.${trigger.priority}`) });
    case "BEFORE_DATE":
      return trigger.days === 0
        ? t(`rules.when.onDay.${trigger.date}`)
        : t(`rules.when.before.${trigger.date}`, { count: trigger.days });
    case "UNCHANGED":
      return t("rules.when.unchanged", {
        count: trigger.days,
        place: place(trigger.columnId),
      });
    case "WEEKLY":
      return t("rules.when.weekly", {
        weekday: weekdayName(trigger.weekday, locale),
        place: place(trigger.columnId),
      });
  }
}

/** The whole rule as one sentence: "Wenn das Label „Dringend“ gesetzt wird: Priorität Hoch". */
export function describeRule(
  t: TFunction,
  rule: Pick<ProjectRuleInfo, "trigger" | "actions">,
  names: StepNames,
  locale: string,
): string {
  return t("rules.sentence", {
    when: describeTrigger(t, rule.trigger, names, locale),
    then: describeSteps(t, rule.actions, names),
  });
}

/**
 * Why the rule did not do all it says the last time it ran, as one or two sentences. A rule by
 * time (E6) acts as who saved it last, any other as who made the change.
 */
export function lastErrorText(t: TFunction, error: RuleLastError, trigger: RuleTrigger): string {
  if (error.reason === "TOO_MANY") {
    return t(trigger.kind === "WEEKLY" ? "rules.error.TOO_MANY_WEEK" : "rules.error.TOO_MANY", {
      max: RULE_TASKS_PER_DAY,
    });
  }
  const reason =
    error.reason === "NO_RIGHT" && isTimeTrigger(trigger)
      ? t("rules.error.NO_RIGHT_SAVED")
      : error.reason === "NO_RIGHT" || error.reason === "TOO_OFTEN"
        ? t(`rules.error.${error.reason}`)
        : t(`automation.skip.${error.reason}`);
  return error.kind === null
    ? t("rules.lastError", { reason })
    : t("rules.lastErrorStep", { step: t(`automation.kind.${error.kind}`), reason });
}

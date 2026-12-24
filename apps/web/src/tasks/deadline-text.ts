import { type DeadlineFields, deadlineState } from "@hakerl/shared";
import type { TFunction } from "i18next";

import { describeDay } from "@/lib/day-text";

/**
 * How the hard deadline (A20) reads: "Muss bis Fr., 27. Nov.", "Muss heute fertig sein" or
 * "Harter Termin verpasst". Null without one, and for a done task: then it no longer matters.
 */
export function describeDeadline(
  task: DeadlineFields,
  today: string,
  locale: string,
  t: TFunction,
): string | null {
  const state = deadlineState(task, today);
  if (state === "none" || state === "done" || !task.deadline) return null;
  if (state === "upcoming") {
    return t("tasks.deadline.by", { day: describeDay(task.deadline, "", today, locale, t) });
  }
  return t(`tasks.deadline.${state}`);
}

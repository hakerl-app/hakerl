import type { TFunction } from "i18next";

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Leads offered in the form, in minutes before the due moment. */
export const REMINDER_LEADS = [0, 10, 30, HOUR, 2 * HOUR, DAY, 2 * DAY, WEEK] as const;

/**
 * A lead in words, in the largest unit that fits without a fraction.
 * Examples: 0 → "Zur Fälligkeit", 90 → "90 Minuten vor der Fälligkeit", 2880 → "2 Tage vor der Fälligkeit".
 */
export function describeLead(t: TFunction, minutes: number): string {
  if (minutes === 0) return t("tasks.reminders.atDue");
  if (minutes % WEEK === 0) return t("tasks.reminders.before.weeks", { count: minutes / WEEK });
  if (minutes % DAY === 0) return t("tasks.reminders.before.days", { count: minutes / DAY });
  if (minutes % HOUR === 0) return t("tasks.reminders.before.hours", { count: minutes / HOUR });
  return t("tasks.reminders.before.minutes", { count: minutes });
}

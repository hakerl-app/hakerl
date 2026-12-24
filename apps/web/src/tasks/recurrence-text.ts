import type { RecurrenceRule } from "@hakerl/shared";
import type { TFunction } from "i18next";

/** Name of a weekday; 1 = Monday … 7 = Sunday. */
export function weekdayName(weekday: number, locale: string, width: "long" | "short" = "long") {
  // 1 January 2024 was a Monday.
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, 0, weekday)),
  );
}

/** Name of a month; 1 = January. */
export function monthName(month: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, month - 1, 1)),
  );
}

/** A plain date ("YYYY-MM-DD") for people, e.g. "Mo., 07.12.2026". */
export function formatDay(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00.000Z`));
}

/**
 * A repetition in words.
 * Examples: "Jede Woche am Montag und Donnerstag", "Alle 3 Monate am 31.",
 * "Jeden Monat am letzten Freitag", "Alle 10 Tage, gezählt ab dem Abhaken, bis Do., 31.12.2026".
 */
export function describeRecurrence(t: TFunction, rule: RecurrenceRule, locale: string): string {
  const every = t(`tasks.recurrence.every.${rule.unit}`, { count: rule.interval });
  let text = every;
  if (rule.mode === "COMPLETION") {
    text = t("tasks.recurrence.afterCompletion", { every });
  } else if (rule.weekdays) {
    const days = [...rule.weekdays]
      .sort((a, b) => a - b)
      .map((weekday) => weekdayName(weekday, locale));
    text = t("tasks.recurrence.onWeekdays", {
      every,
      days: new Intl.ListFormat(locale, { type: "conjunction" }).format(days),
    });
  } else if (rule.monthly?.kind === "DAY") {
    text = t("tasks.recurrence.onDay", { every, day: rule.monthly.day });
  } else if (rule.monthly?.kind === "NTH_WEEKDAY") {
    text = t("tasks.recurrence.onNth", {
      every,
      nth: t(`tasks.recurrence.nth.${rule.monthly.nth}`),
      weekday: weekdayName(rule.monthly.weekday, locale),
    });
  } else if (rule.yearly) {
    text = t("tasks.recurrence.onDate", {
      every,
      day: rule.yearly.day,
      month: monthName(rule.yearly.month, locale),
    });
  }
  return rule.endDate
    ? t("tasks.recurrence.until", { rule: text, date: formatDay(rule.endDate, locale) })
    : text;
}

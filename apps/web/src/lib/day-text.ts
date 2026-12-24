import { addDays } from "@hakerl/shared";
import type { TFunction } from "i18next";

/**
 * How a day reads everywhere in the app (design guide, "Gestaltung 2"): "Heute", "Morgen",
 * else "So., 29. Nov."; a day of another year carries its year. With a time: "So., 29. Nov.,
 * 14:00". The words follow the language of the app, never the one of the browser.
 */
export function describeDay(
  day: string,
  time: string,
  today: string,
  locale: string,
  t: TFunction,
): string {
  const text =
    day === today
      ? t("date.today")
      : day === addDays(today, 1)
        ? t("date.tomorrow")
        : new Intl.DateTimeFormat(locale, {
            weekday: "short",
            day: "numeric",
            month: "short",
            ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
            // A day without a zone is the same day everywhere.
            timeZone: "UTC",
          }).format(new Date(`${day}T00:00:00.000Z`));
  return time ? `${text}, ${time}` : text;
}

/** Reads a time of day as people type it; it lives in the shared rules of quick entry (B4). */
export { parseTime } from "@hakerl/shared";

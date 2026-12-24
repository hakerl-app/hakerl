import { dateInZone, type DueFields, type DueState, dueState } from "@hakerl/shared";
import type { TFunction } from "i18next";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface DueLabel {
  state: Exclude<DueState, "none">;
  /** Text for cards and lists, e.g. "Fr., 27. Nov.", "Heute, 10:00", "Überfällig seit Mo" */
  text: string;
}

/**
 * How a due date reads for one user (design guide "Karte"): "Heute" for today, overdue tasks
 * say so in words, everything else shows weekday and date. Returns null without a due date.
 */
export function describeDue(
  task: DueFields,
  now: Date,
  timeZone: string,
  locale: string,
  t: TFunction,
): DueLabel | null {
  const state = dueState(task, now, timeZone);
  if (state === "none" || !task.dueDate) return null;

  // A day without a time is the same day everywhere: format it as a UTC date.
  const instant = task.dueAt ? new Date(task.dueAt) : new Date(`${task.dueDate}T00:00:00.000Z`);
  const zone = task.dueAt ? timeZone : "UTC";
  const sameYear = dateInZone(instant, zone).slice(0, 4) === dateInZone(now, timeZone).slice(0, 4);
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: zone,
  }).format(instant);
  const time = task.dueAt
    ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone }).format(
        instant,
      )
    : null;
  const dayAndTime = time ? `${day}, ${time}` : day;

  if (state === "today") {
    return { state, text: time ? t("tasks.due.todayAt", { time }) : t("tasks.due.today") };
  }
  if (state === "overdue") {
    const dueToday = dateInZone(instant, zone) === dateInZone(now, timeZone);
    const recent = now.getTime() - instant.getTime() < 6 * DAY_MS;
    // Earlier today: the time. Within the last days: the weekday. Otherwise the date.
    const when =
      dueToday && time
        ? time
        : recent
          ? new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: zone }).format(instant)
          : day;
    return { state, text: t("tasks.due.overdueSince", { when }) };
  }
  return { state, text: dayAndTime };
}

import {
  dateInZone,
  daysBetween,
  type NotificationInfo,
  type NotificationType,
} from "@hakerl/shared";
import type { TFunction } from "i18next";

/** The kinds in the order the settings list them: what others do first, then the calendar. */
export const NOTIFICATION_ORDER: readonly NotificationType[] = [
  "ASSIGNED",
  "MENTIONED",
  "COMMENT",
  "TASK_DONE",
  "TASK_REOPENED",
  "APPROVAL_ASKED",
  "APPROVAL_GRANTED",
  "APPROVAL_REFUSED",
  "PROJECT_ADDED",
  "DUE_TODAY",
  "OVERDUE",
  "DEADLINE",
  "REMINDER",
];

/** The kinds that only admins are told about: they follow the others in the settings. */
export const ADMIN_NOTIFICATIONS: readonly NotificationType[] = [
  "AI_BUDGET_WARNING",
  "AI_BUDGET_REACHED",
  "BACKUP_PROBLEM",
];

/** Where a notification for admins leads: to the settings it is about. */
export const adminNotificationPath = (type: NotificationType): string =>
  type === "BACKUP_PROBLEM" ? "/settings/system" : "/settings/ai";

/** The month "2026-11" written out, e.g. "November 2026". */
function monthName(month: string, locale: string): string {
  const first = new Date(`${month}-01T00:00:00.000Z`);
  if (Number.isNaN(first.getTime())) return month;
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(first);
}

/** The day an instant was on, written out, e.g. "21. Dezember 2026". */
function dayName(instant: string, locale: string): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return instant;
  return new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(date);
}

/**
 * A notification as one sentence, e.g. "Anna Kern hat dir „Router tauschen“ zugewiesen".
 * Somebody whose account is gone is "Jemand".
 */
export function describeNotification(
  t: TFunction,
  notification: NotificationInfo,
  locale = "de",
): string {
  if (notification.type === "BACKUP_PROBLEM") {
    // The title says when the last good backup was.
    return notification.title === "never"
      ? t("notifications.backupNever")
      : t("notifications.text.BACKUP_PROBLEM", { title: dayName(notification.title, locale) });
  }
  return t(`notifications.text.${notification.type}`, {
    actor: notification.actor?.name ?? t("notifications.somebody"),
    // A notification about the AI budget names its month.
    title: ADMIN_NOTIFICATIONS.includes(notification.type)
      ? monthName(notification.title, locale)
      : notification.title,
  });
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * When something happened, as people say it: "gerade eben", "vor 5 Minuten", "vor 3 Stunden",
 * "gestern", "vor 4 Tagen", and from a week on the date. From 24 hours on the days are days
 * on the calendar of the user: Wednesday evening is "vorgestern" on Friday morning.
 */
export function describeWhen(
  t: TFunction,
  locale: string,
  instant: Date,
  now: Date,
  timeZone: string,
): string {
  const ago = now.getTime() - instant.getTime();
  if (ago < MINUTE) return t("notifications.justNow");
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (ago < HOUR) return relative.format(-Math.floor(ago / MINUTE), "minute");
  if (ago < DAY) return relative.format(-Math.floor(ago / HOUR), "hour");
  const days = daysBetween(dateInZone(instant, timeZone), dateInZone(now, timeZone));
  if (days < 7) return relative.format(-days, "day");
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(instant);
}

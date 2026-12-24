import { z } from "zod";

import { addDays } from "./calendar.js";
import {
  calendarDateSchema,
  dateInZone,
  timeInZone,
  timeOfDaySchema,
  zonedTimeToInstant,
} from "./due.js";

// Reminders (A4, spec 4.2): they belong to the user who sets them, several per task.
// - ABSOLUTE: a date and time the user picks, on the clocks of their time zone.
// - RELATIVE: so many minutes before the task is due; it moves when the due date moves.

/** For a due date without a time of day, a relative reminder counts from this time on the due day. */
export const REMINDER_DEFAULT_TIME = "09:00";
/** Longest lead of a relative reminder: 366 days. */
export const REMINDER_MAX_OFFSET_MINUTES = 366 * 24 * 60;
/** How many reminders one user can set on one task. */
export const REMINDERS_PER_TASK = 10;

const DAY_MINUTES = 24 * 60;

export const REMINDER_KINDS = ["ABSOLUTE", "RELATIVE"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/**
 * PENDING: waiting for its time (a relative reminder on a task without a due date waits for one).
 * SENT: the notification was created. EXPIRED: the time passed without one, because it was
 * already over when the reminder was set, or the task was done, deleted or out of reach.
 */
export const REMINDER_STATUSES = ["PENDING", "SENT", "EXPIRED"] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

/** A reminder of the current user on a task. */
export interface ReminderInfo {
  readonly id: string;
  readonly taskId: string;
  readonly kind: ReminderKind;
  /** RELATIVE only: minutes before the task is due; 0 means at the due moment. */
  readonly offsetMinutes: number | null;
  /** When it fires or fired; null for a relative reminder while the task has no due date. */
  readonly remindAt: string | null;
  readonly status: ReminderStatus;
}

/** Body of POST /api/tasks/:id/reminders. */
export const createReminderRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("ABSOLUTE"),
    /** Date and time on the clocks of the user's own time zone. */
    at: z.strictObject({ date: calendarDateSchema, time: timeOfDaySchema }),
  }),
  z.strictObject({
    kind: z.literal("RELATIVE"),
    offsetMinutes: z.number().int().min(0).max(REMINDER_MAX_OFFSET_MINUTES),
  }),
]);
export type CreateReminderRequest = z.infer<typeof createReminderRequestSchema>;

/**
 * The instant a relative reminder fires, or null while the task has no due date.
 *
 * The due moment is the due time; for a due date without a time it is REMINDER_DEFAULT_TIME on
 * that day, on the clocks of the reminder's owner. Whole days of the lead are taken off on the
 * calendar ("one day before 10:00" is 10:00 the day before, also across a clock change); the
 * rest is taken off as plain minutes.
 *
 * Example: due 2026-03-30 10:00 in Europe/Vienna, lead 1 day
 *   → 2026-03-29 10:00 Vienna time, although the night in between has only 23 hours.
 */
export function relativeReminderInstant(
  due: { readonly dueDate: string | null; readonly dueAt: string | Date | null },
  offsetMinutes: number,
  timeZone: string,
): Date | null {
  if (!due.dueDate) return null;
  const dueMoment = due.dueAt
    ? new Date(due.dueAt)
    : zonedTimeToInstant(due.dueDate, REMINDER_DEFAULT_TIME, timeZone);
  const days = Math.floor(offsetMinutes / DAY_MINUTES);
  const minutes = offsetMinutes % DAY_MINUTES;
  const dayShifted =
    days === 0
      ? dueMoment
      : zonedTimeToInstant(
          addDays(dateInZone(dueMoment, timeZone), -days),
          timeInZone(dueMoment, timeZone),
          timeZone,
        );
  return new Date(dayShifted.getTime() - minutes * 60_000);
}

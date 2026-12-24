import { z } from "zod";

import type { ViewTask } from "./views.js";

// "Mein Tag" (B1, spec 4.3).
// - Per user and calendar day: a list of references to tasks, ordered by hand.
// - A task gets on the list only by being added, never by itself.
// - At midnight on the user's clocks a new, empty list begins.
// - Suggestions: hard deadline today or tomorrow (A20), due today, overdue, on the last list and still open, assigned to the user
//   with high priority; last, what the user noted for themselves without a due date (V71).

/** Why a task is suggested, in the order the suggestions are shown. */
export const MY_DAY_REASONS = [
  "deadline",
  "dueToday",
  "overdue",
  "lastList",
  "assigned",
  "noDate",
] as const;
export type MyDayReason = (typeof MY_DAY_REASONS)[number];

/** A task that could go on today's list. Every task is suggested once, for its first reason. */
export interface MyDaySuggestion extends ViewTask {
  readonly reason: MyDayReason;
}

/** Most tasks on the list of one day. */
export const MY_DAY_LIMIT = 100;
/** Most suggestions shown at once. */
export const MY_DAY_SUGGESTIONS = 30;
/** Most suggestions among the user's own tasks without a due date, newest first (V71). */
export const MY_DAY_OWN_SUGGESTIONS = 10;
/** How many days back the last list is looked for (a weekend and a few days off). */
export const MY_DAY_LOOK_BACK_DAYS = 7;

/** The schedule (B14) counts in quarters of an hour. */
export const SCHEDULE_STEP = 15;
/** Longest time one task takes in the schedule: twelve hours. */
export const SCHEDULE_MAX_MINUTES = 720;
/** Length of a task without an estimate. */
export const SCHEDULE_DEFAULT_MINUTES = 30;
export const MINUTES_PER_DAY = 1440;

/** When a task of today is planned (B14), on the clocks of the user. */
export interface ScheduledTask {
  readonly taskId: string;
  /** Minutes after midnight. */
  readonly start: number;
  readonly minutes: number;
}

export interface MyDayInfo {
  /** The calendar day of the list, on the clocks of the user: "YYYY-MM-DD". */
  readonly day: string;
  /** The tasks of the day in the order set by hand; done ones stay until the day ends. */
  readonly tasks: readonly ViewTask[];
  readonly suggestions: readonly MyDaySuggestion[];
  /** The tasks of the day that have a time in the schedule (B14), earliest first. */
  readonly schedule: readonly ScheduledTask[];
}

export const addToMyDayRequestSchema = z.strictObject({ taskId: z.uuid() });
export type AddToMyDayRequest = z.infer<typeof addToMyDayRequestSchema>;

/** Body of PUT /api/my-day/:taskId/time (B14). It ends at midnight at the latest. */
export const scheduleTaskSchema = z
  .strictObject({
    start: z
      .int()
      .min(0)
      .max(MINUTES_PER_DAY - SCHEDULE_STEP)
      .multipleOf(SCHEDULE_STEP),
    minutes: z.int().min(SCHEDULE_STEP).max(SCHEDULE_MAX_MINUTES).multipleOf(SCHEDULE_STEP),
  })
  .refine((time) => time.start + time.minutes <= MINUTES_PER_DAY, {
    error: "the task has to end on the same day",
  });
export type ScheduleTaskRequest = z.infer<typeof scheduleTaskSchema>;

/** The new order: ids of tasks on the list, first to last. Tasks left out keep their order after these. */
export const orderMyDayRequestSchema = z.strictObject({
  taskIds: z.array(z.uuid()).max(MY_DAY_LIMIT),
});
export type OrderMyDayRequest = z.infer<typeof orderMyDayRequestSchema>;

/**
 * A plan for today that the user takes over (K4, K5): these tasks first, in this order. What
 * is on the list and not named stays behind them.
 */
export const planMyDayRequestSchema = z.strictObject({
  taskIds: z.array(z.uuid()).min(1).max(MY_DAY_LIMIT),
});
export type PlanMyDayRequest = z.infer<typeof planMyDayRequestSchema>;

/** How long a task is planned for at first (B14): its estimate in full quarters, or half an hour. */
export function scheduleLength(estimateMinutes: number | null | undefined): number {
  if (!estimateMinutes) return SCHEDULE_DEFAULT_MINUTES;
  return Math.min(SCHEDULE_MAX_MINUTES, Math.ceil(estimateMinutes / SCHEDULE_STEP) * SCHEDULE_STEP);
}

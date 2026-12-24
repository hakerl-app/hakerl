import { z } from "zod";

import { addDays } from "./calendar.js";

// Due dates (A2, spec 4.2): a calendar date, optionally with a time of day.
// - Without a time the due date is the same calendar day for everybody ("floating" date).
// - With a time it is an instant: the wall-clock time in the time zone of the user who set it.
// - An open task is overdue from the day after its due date; with a time, from that time on.

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** True for "YYYY-MM-DD" strings that name a day that exists (not 2026-02-30). */
export function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export const calendarDateSchema = z
  .string()
  .refine(isCalendarDate, { error: "must be a date in the form YYYY-MM-DD" });

export const timeOfDaySchema = z
  .string()
  .regex(TIME_PATTERN, { error: "must be a time in the form HH:MM" });

/** A due date as the interface sends it: date and optional time in the user's own time zone. */
export const dueInputSchema = z.strictObject({
  date: calendarDateSchema,
  time: timeOfDaySchema.nullable().default(null),
});
export type DueInput = z.infer<typeof dueInputSchema>;

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** What the clocks in a time zone show at an instant. */
function wallClock(instant: Date, timeZone: string): WallClock {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts["year"] ?? 0,
    month: parts["month"] ?? 0,
    day: parts["day"] ?? 0,
    hour: parts["hour"] ?? 0,
    minute: parts["minute"] ?? 0,
  };
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** The calendar date ("YYYY-MM-DD") in a time zone at an instant. */
export function dateInZone(instant: Date, timeZone: string): string {
  const { year, month, day } = wallClock(instant, timeZone);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** The time of day ("HH:MM") in a time zone at an instant. */
export function timeInZone(instant: Date, timeZone: string): string {
  const { hour, minute } = wallClock(instant, timeZone);
  return `${pad(hour)}:${pad(minute)}`;
}

/**
 * The instant at which the clocks in the time zone show the given date and time.
 * Around clock changes: a time that is skipped (spring) moves forward by the size of the gap;
 * a time that happens twice (autumn) means its first occurrence.
 */
export function zonedTimeToInstant(date: string, time: string, timeZone: string): Date {
  const dateMatch = DATE_PATTERN.exec(date);
  const timeMatch = TIME_PATTERN.exec(time);
  if (!dateMatch || !timeMatch || !isCalendarDate(date)) {
    throw new RangeError(`Not a date and time: ${date} ${time}`);
  }
  // The wanted wall-clock reading, written as if it were UTC.
  const wanted = Date.UTC(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
  );
  const reading = (utc: number): number => {
    const clock = wallClock(new Date(utc), timeZone);
    return Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute);
  };
  // The zone's offsets a day before and a day after cover both sides of any clock change.
  const offsets = [
    reading(wanted - DAY_MS) - (wanted - DAY_MS),
    reading(wanted + DAY_MS) - (wanted + DAY_MS),
  ];
  const candidates = [...new Set(offsets)].map((offset) => wanted - offset).sort((a, b) => a - b);
  const exact = candidates.find((candidate) => reading(candidate) === wanted);
  // No exact match: the time is skipped; the offset from before the change moves it forward.
  return new Date(exact ?? wanted - (offsets[0] ?? 0));
}

/** The due fields of a task as the API reports them. */
export interface DueFields {
  /** Calendar date "YYYY-MM-DD", or null without a due date. */
  readonly dueDate: string | null;
  /** The instant (ISO string) when a time of day is set, else null. */
  readonly dueAt: string | null;
  readonly done: boolean;
}

/**
 * - "none": no due date
 * - "done": the task is done (never overdue)
 * - "overdue": open and past due (spec 4.2)
 * - "today": open and due today in the given time zone
 * - "upcoming": open and due later
 */
export type DueState = "none" | "done" | "overdue" | "today" | "upcoming";

/** The calendar day a task is due on, as the given time zone sees it. */
export function dueDay(task: DueFields, timeZone: string): string | null {
  if (task.dueAt) return dateInZone(new Date(task.dueAt), timeZone);
  return task.dueDate;
}

/** Classifies a task's due date for a user in the given time zone at the given moment. */
export function dueState(task: DueFields, now: Date, timeZone: string): DueState {
  const day = dueDay(task, timeZone);
  if (!day) return "none";
  if (task.done) return "done";
  const today = dateInZone(now, timeZone);
  if (task.dueAt) {
    if (now.getTime() > new Date(task.dueAt).getTime()) return "overdue";
  } else if (today > day) {
    // Without a time: overdue from the day after the due date.
    return "overdue";
  }
  return day === today ? "today" : "upcoming";
}

// The hard deadline (A20, spec 4.2): "muss fertig sein bis", a calendar day without a
// time, next to the due date ("mache ich am"). The two do not depend on each other.

/** The hard deadline of a task as the API reports it; missing means none. */
export interface DeadlineFields {
  /** Calendar date "YYYY-MM-DD", or null. */
  readonly deadline?: string | null | undefined;
  readonly done: boolean;
}

/**
 * - "none": no hard deadline
 * - "done": the task is done, so the deadline no longer matters
 * - "missed": open, and the day has passed
 * - "today", "tomorrow", "upcoming": open, and the day is still ahead
 */
export type DeadlineState = "none" | "done" | "missed" | "today" | "tomorrow" | "upcoming";

/** Classifies the hard deadline of a task on a calendar day of the user. */
export function deadlineState(task: DeadlineFields, today: string): DeadlineState {
  const day = task.deadline;
  if (!day) return "none";
  if (task.done) return "done";
  if (day < today) return "missed";
  if (day === today) return "today";
  return day === addDays(today, 1) ? "tomorrow" : "upcoming";
}

/** What decides where a task stands in lists by date: its due date and its hard deadline. */
export type PlanFields = DueFields & DeadlineFields;

/** The day a task stands under: the day of its due date, without one its hard deadline. */
export function planDay(task: PlanFields, timeZone: string): string | null {
  return dueDay(task, timeZone) ?? task.deadline ?? null;
}

/**
 * The state a task has in lists by date. Like `dueState`; without a due date the hard deadline
 * takes its place, and a missed hard deadline makes a task overdue whatever its due date.
 */
export function planState(task: PlanFields, now: Date, timeZone: string): DueState {
  const deadline = deadlineState(task, dateInZone(now, timeZone));
  if (deadline === "missed") return "overdue";
  const due = dueState(task, now, timeZone);
  if (due !== "none") return due;
  return deadline === "tomorrow" ? "upcoming" : deadline;
}

/** Whether a task belongs to today: by its due date, or because it must be done by today. */
export function planToday(task: PlanFields, now: Date, timeZone: string): boolean {
  const today = dateInZone(now, timeZone);
  return planDay(task, timeZone) === today || task.deadline === today;
}

import { z } from "zod";

import type { UserSummary } from "./directory.js";
import { calendarDateSchema } from "./due.js";

/**
 * Time of a task (A16, spec 4.19): an estimate in minutes on the task, and entries of
 * time spent, one per person and day each, which add up.
 */

/** The longest estimate: 999 hours. */
export const ESTIMATE_MAX_MINUTES = 999 * 60;
/** The longest entry: one day. */
export const TIME_ENTRY_MAX_MINUTES = 24 * 60;
export const TIME_NOTE_MAX = 200;
/** The most entries of one task. */
export const TIME_ENTRIES_MAX = 1000;
/** How far back an entry may go, in days. */
export const TIME_ENTRY_DAYS_BACK = 366;

export const estimateMinutesSchema = z.number().int().min(1).max(ESTIMATE_MAX_MINUTES);

/** Body of POST /api/tasks/:id/time. */
export const createTimeEntryRequestSchema = z.strictObject({
  minutes: z.number().int().min(1).max(TIME_ENTRY_MAX_MINUTES),
  /** The day the time was spent, on the clocks of the user. */
  day: calendarDateSchema,
  note: z.string().trim().max(TIME_NOTE_MAX).optional(),
});
export type CreateTimeEntryRequest = z.infer<typeof createTimeEntryRequestSchema>;

/** One entry of time spent on a task (A16). */
export interface TimeEntryInfo {
  readonly id: string;
  readonly minutes: number;
  readonly day: string;
  readonly note: string | null;
  /** Null once the account that made it is deleted (I6). */
  readonly user: UserSummary | null;
  /** Whether it is the requesting user's own: only those can be deleted. */
  readonly mine: boolean;
  readonly createdAt: string;
}

const HOURS = String.raw`(?:h|std|stunden?|hours?|hrs?)\.?`;
const MINUTES = String.raw`(?:m|min|minuten?|minutes?|mins)\.?`;
const SPOKEN = new RegExp(String.raw`^(?:(\d+(?:\.\d+)?)\s*${HOURS})?\s*(?:(\d+)\s*${MINUTES})?$`);

/**
 * Reads a duration as people type it: "2" and "1,5" (hours, V75), "1:30", "1 h 30 min",
 * "1 Std. 30 Min.", "45m". Null for anything else, for nothing, and beyond 999 hours.
 */
export function parseDuration(text: string): number | null {
  const input = text.trim().toLowerCase().replace(",", ".");
  if (input === "") return null;
  let minutes: number | null = null;
  const clock = /^(\d+):([0-5]\d)$/.exec(input);
  if (/^\d+(\.\d+)?$/.test(input)) {
    minutes = Math.round(Number(input) * 60);
  } else if (clock) {
    minutes = Number(clock[1]) * 60 + Number(clock[2]);
  } else {
    const spoken = SPOKEN.exec(input);
    if (spoken && (spoken[1] !== undefined || spoken[2] !== undefined)) {
      minutes = Math.round(Number(spoken[1] ?? 0) * 60) + Number(spoken[2] ?? 0);
    }
  }
  return minutes !== null && minutes >= 1 && minutes <= ESTIMATE_MAX_MINUTES ? minutes : null;
}

/** Hours and minutes of a duration, for the words of the interface. */
export function splitDuration(minutes: number): { hours: number; minutes: number } {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

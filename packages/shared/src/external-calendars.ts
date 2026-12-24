import { z } from "zod";

// Calendars of other programs in "Mein Tag" (F8, spec 4.26).

/** How many calendars one person may add. */
export const EXTERNAL_CALENDAR_LIMIT = 5;
export const EXTERNAL_CALENDAR_NAME_MAX = 60;
export const EXTERNAL_CALENDAR_URL_MAX = 2000;

/** Why the last reading failed. */
export const CALENDAR_PROBLEMS = [
  /** No answer, or one that says "later". */
  "unreachable",
  /** The address is not valid any more (401, 403, 404 …). */
  "refused",
  /** Something else than a calendar came back. */
  "notCalendar",
  "tooLarge",
  /** Not https, or an address in the own network. */
  "notAllowed",
  /** The stored address cannot be read any more: APP_SECRET was changed. */
  "unreadable",
] as const;
export type CalendarProblem = (typeof CALENDAR_PROBLEMS)[number];

/** A calendar as the settings show it: the address itself never comes back. */
export interface ExternalCalendarInfo {
  readonly id: string;
  readonly name: string;
  /** The host of the address, e.g. "outlook.office365.com". */
  readonly host: string;
  readonly createdAt: string;
  /** The last reading that worked. */
  readonly fetchedAt: string | null;
  readonly problem: CalendarProblem | null;
}

/** An appointment of today, only to look at. */
export interface ExternalEvent {
  readonly calendarId: string;
  readonly calendar: string;
  readonly title: string;
  readonly location: string;
  /** Minutes after midnight on the clocks of the user; null for the whole day. */
  readonly start: number | null;
  readonly minutes: number | null;
}

export interface ExternalEventsInfo {
  readonly day: string;
  readonly events: readonly ExternalEvent[];
  /** The names of the calendars whose last reading failed; what they show may be old. */
  readonly failed: readonly string[];
}

const nameSchema = z.string().trim().min(1).max(EXTERNAL_CALENDAR_NAME_MAX);

export const createExternalCalendarSchema = z.strictObject({
  name: nameSchema,
  url: z.string().trim().min(1).max(EXTERNAL_CALENDAR_URL_MAX),
});
export type CreateExternalCalendarRequest = z.infer<typeof createExternalCalendarSchema>;

export const renameExternalCalendarSchema = z.strictObject({ name: nameSchema });
export type RenameExternalCalendarRequest = z.infer<typeof renameExternalCalendarSchema>;

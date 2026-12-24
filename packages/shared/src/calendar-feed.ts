import { z } from "zod";

/**
 * The calendar subscription (F4): a secret address that Outlook and other calendar apps
 * fetch. The feed shows open tasks with a due date as events; spec 4.14.
 */
export const CALENDAR_FEED_SCOPES = ["VISIBLE", "ASSIGNED"] as const;
export type CalendarFeedScope = (typeof CALENDAR_FEED_SCOPES)[number];

/** How far back and ahead the feed reaches, in days from today. */
export const CALENDAR_FEED_DAYS_BACK = 90;
export const CALENDAR_FEED_DAYS_AHEAD = 365;
/** Most events in one feed. */
export const CALENDAR_FEED_MAX_EVENTS = 2000;
/** Fetches one feed may have within a minute. */
export const CALENDAR_FEED_FETCHES_PER_MINUTE = 60;
/** The secret part of the address: 43 characters of base64url (256 bits). */
export const CALENDAR_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** POST and PATCH /api/calendar/feed: what the feed shows. */
export const calendarFeedRequestSchema = z.strictObject({
  scope: z.enum(CALENDAR_FEED_SCOPES),
});
export type CalendarFeedRequest = z.infer<typeof calendarFeedRequestSchema>;

/** The subscription as its owner sees it: never the address, which only its creation shows. */
export interface CalendarFeedInfo {
  readonly scope: CalendarFeedScope;
  readonly createdAt: string;
  readonly lastFetchedAt: string | null;
}

/** GET /api/calendar/feed */
export interface CalendarFeedState {
  readonly feed: CalendarFeedInfo | null;
}

/** The answer to a new address: the address, this one time, and the subscription. */
export interface CreatedCalendarFeed {
  readonly url: string;
  readonly feed: CalendarFeedInfo;
}

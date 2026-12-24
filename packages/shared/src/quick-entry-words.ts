import { addDays, formatDay, isoWeekday, parseDay } from "./calendar.js";
import { isCalendarDate } from "./due.js";

// What quick entry (B4) needs in every language (J8): words of a line, days, and times.

/**
 * Reads a time of day as people type it: "14", "9:30", "14.30", "1430", "9 Uhr", "9am",
 * "2:30 pm". Returns "HH:MM", or null when the text is no time.
 */
export function parseTime(text: string): string | null {
  const match = /^(\d{1,2})(?:\s*[:.,h]\s*(\d{1,2})|(\d{2}))?\s*(?:uhr|([ap])\.?m\.?)?$/i.exec(
    text.trim(),
  );
  if (!match) return null;
  let hour = Number(match[1]);
  const half = match[4]?.toLowerCase();
  if (half) {
    // Twelve hours, twice: 12am is midnight, 12pm is noon.
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "p" ? 12 : 0);
  }
  const minute = Number(match[2] ?? match[3] ?? 0);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** A word of the line. */
export interface Token {
  readonly text: string;
  /** Lower case, without brackets and quotes around it and punctuation after it. */
  readonly word: string;
  /** Where the word itself stands in the line, without what was taken off it. */
  readonly start: number;
  readonly end: number;
}

/** The next day with this weekday after today (today itself does not count). */
export function nextWeekday(today: string, weekday: number): string {
  const ahead = (weekday - isoWeekday(today) + 7) % 7 || 7;
  return addDays(today, ahead);
}

/** The Monday of the week after this one. */
export const nextMonday = (today: string) => addDays(today, 8 - isoWeekday(today));

/** A day without a year: this year, or the next when it is past. */
export function nextDate(today: string, month: number, day: number, year?: number): string | null {
  const { year: now } = parseDay(today);
  const full = year === undefined ? now : year < 100 ? 2000 + year : year;
  const date = formatDay(full, month, day);
  if (year === undefined) {
    // A day that is past this year, or does not exist this year (29 February): the next one.
    for (let ahead = 0; ahead <= 8; ahead += 1) {
      const candidate = formatDay(now + ahead, month, day);
      if (isCalendarDate(candidate) && candidate >= today) return candidate;
    }
    return null;
  }
  return isCalendarDate(date) ? date : null;
}

/** One match: how many tokens it takes from `index` on, and what it means. */
export interface DayMatch {
  readonly take: number;
  readonly date: string;
}
export interface TimeMatch {
  readonly take: number;
  readonly time: string;
}

/** The words of one language. */
export interface Vocabulary {
  /** A part of the day after a day ("tomorrow morning") gives a time. */
  readonly dayParts: Readonly<Record<string, string>>;
  /** A day starting at token `index`, with the words that lead to it ("by Friday"). */
  readonly matchDay: (tokens: readonly Token[], index: number, today: string) => DayMatch | null;
  /** A time starting at token `index`. */
  readonly matchTime: (tokens: readonly Token[], index: number) => TimeMatch | null;
}

// Calendar arithmetic on plain dates ("YYYY-MM-DD"), free of time zones and clock changes.

export interface CalendarDay {
  readonly year: number;
  /** 1 = January. */
  readonly month: number;
  readonly day: number;
}

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

export function parseDay(date: string): CalendarDay {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  return { year, month, day };
}

export function formatDay(year: number, month: number, day: number): string {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** The calendar date so many days later (or earlier, for a negative number). */
export function addDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/** Whole days from one calendar date to another; negative when the second one is earlier. */
export function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;
}

/** Number of days in a month; month 1 = January. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Day of the week as in ISO 8601: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;
}

/** The Monday of the week a day lies in. */
export function mondayOf(day: string): string {
  return addDays(day, 1 - isoWeekday(day));
}

/** Year and month so many months after the month of a date. */
export function shiftMonth(date: string, months: number): { year: number; month: number } {
  const { year, month } = parseDay(date);
  const index = year * 12 + (month - 1) + months;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * A day of a month; a day the month does not have means its last day
 * (spec 4.2: the 31st in February is the 28th or 29th).
 */
export function clampedDay(year: number, month: number, day: number): string {
  return formatDay(year, month, Math.min(day, daysInMonth(year, month)));
}

/**
 * The n-th given weekday of a month; nth = -1 means the last one.
 * Example: nthWeekdayOfMonth(2026, 12, 2, 2) → "2026-12-08", the second Tuesday.
 */
export function nthWeekdayOfMonth(
  year: number,
  month: number,
  nth: number,
  weekday: number,
): string {
  if (nth === -1) {
    const last = daysInMonth(year, month);
    const back = (isoWeekday(formatDay(year, month, last)) - weekday + 7) % 7;
    return formatDay(year, month, last - back);
  }
  const first = 1 + ((weekday - isoWeekday(formatDay(year, month, 1)) + 7) % 7);
  return formatDay(year, month, first + 7 * (nth - 1));
}

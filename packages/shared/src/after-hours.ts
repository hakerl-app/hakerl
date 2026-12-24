import { addDays, isoWeekday } from "./calendar.js";
import { dateInZone, timeInZone } from "./due.js";

/** Work starts at this hour on Monday to Friday … */
export const WORK_START_HOUR = 6;
/** … and ends at this one (B13). */
export const WORK_END_HOUR = 19;

const isWorkday = (date: string) => isoWeekday(date) <= 5;

/**
 * The after-hours hint (B13): Monday to Friday from 19 to 6 o'clock and on Saturday and
 * Sunday, in the user's time zone, a new task without a due date is meant for the next
 * workday that has not begun yet. The app knows no holidays.
 *
 * @returns that workday as "YYYY-MM-DD", or null during working hours
 */
export function afterHoursDueDate(now: Date, timeZone: string): string | null {
  const today = dateInZone(now, timeZone);
  const hour = Number(timeInZone(now, timeZone).slice(0, 2));
  if (isWorkday(today) && hour >= WORK_START_HOUR && hour < WORK_END_HOUR) return null;
  // Early in the morning of a workday, that very day has not begun.
  if (isWorkday(today) && hour < WORK_START_HOUR) return today;
  let day = addDays(today, 1);
  while (!isWorkday(day)) day = addDays(day, 1);
  return day;
}

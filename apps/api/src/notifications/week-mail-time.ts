import {
  dateInZone,
  isoWeekday,
  timeInZone,
  WEEK_MAIL_HOUR,
  WEEK_MAIL_WEEKDAY,
} from "@hakerl/shared";

/** Whether the time of this week's report (D12) has come on a person's clocks: Friday 15:00. */
export function weekMailTime(now: Date, timezone: string): { today: string; reached: boolean } {
  const today = dateInZone(now, timezone);
  const weekday = isoWeekday(today);
  const hour = Number(timeInZone(now, timezone).slice(0, 2));
  return {
    today,
    reached:
      weekday > WEEK_MAIL_WEEKDAY || (weekday === WEEK_MAIL_WEEKDAY && hour >= WEEK_MAIL_HOUR),
  };
}

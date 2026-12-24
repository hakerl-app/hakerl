import { addDays, dateInZone, RULE_CHECK_HOUR, timeInZone } from "@hakerl/shared";

const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** Who saves a rule, with the clocks a rule by time goes by. */
export interface RuleSaver {
  readonly id: string;
  readonly timezone: string;
}

/**
 * What a rule keeps about who saved it, and from when it looks: the day of saving counts as
 * looked at once the hour of the check is over, so that a rule saved on a Monday morning at
 * ten does not run "every Monday" at eleven.
 */
export function savedNow(saver: RuleSaver, now = new Date()) {
  const today = dateInZone(now, saver.timezone);
  const over = Number(timeInZone(now, saver.timezone).slice(0, 2)) >= RULE_CHECK_HOUR;
  return { savedById: saver.id, timeCheckedOn: asDate(over ? today : addDays(today, -1)) };
}

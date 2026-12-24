import { z } from "zod";

import {
  addDays,
  clampedDay,
  daysBetween,
  daysInMonth,
  isoWeekday,
  nthWeekdayOfMonth,
  parseDay,
  shiftMonth,
} from "./calendar.js";
import { calendarDateSchema, isCalendarDate } from "./due.js";

// Repetitions (A5, spec 4.2).
// - Units: day, week, month, year, each "every n".
// - Two kinds: SCHEDULE ("nach Plan") counts from the due date and can name weekdays, a day of
//   the month, the n-th weekday of the month or a day of the year. COMPLETION ("nach
//   Erledigung") counts plain units from the day the task is checked off.
// - A monthly or yearly date that does not exist (31st in February, 29 February) is the last
//   day of that month.
// - A due date that was moved by hand counts as the nearest date of the plan.
// - An optional end date ends the series: no occurrence after it.

export const RECURRENCE_UNITS = ["DAY", "WEEK", "MONTH", "YEAR"] as const;
export type RecurrenceUnit = (typeof RECURRENCE_UNITS)[number];

export const RECURRENCE_MODES = ["SCHEDULE", "COMPLETION"] as const;
export type RecurrenceMode = (typeof RECURRENCE_MODES)[number];

/** Highest "every n". */
export const RECURRENCE_MAX_INTERVAL = 999;

/** 1 = Monday … 7 = Sunday (ISO 8601). */
const weekdaySchema = z.number().int().min(1).max(7);

const monthlySchema = z.discriminatedUnion("kind", [
  /** On a day of the month, e.g. the 31st (the last day in shorter months). */
  z.strictObject({ kind: z.literal("DAY"), day: z.number().int().min(1).max(31) }),
  /** On the n-th weekday of the month; nth = -1 is the last one. */
  z.strictObject({
    kind: z.literal("NTH_WEEKDAY"),
    nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]),
    weekday: weekdaySchema,
  }),
]);

/** Which detail a rule must carry; every other detail must be absent. */
function requiredDetail(rule: {
  unit: RecurrenceUnit;
  mode: RecurrenceMode;
}): "weekdays" | "monthly" | "yearly" | null {
  if (rule.mode !== "SCHEDULE") return null;
  return rule.unit === "WEEK"
    ? "weekdays"
    : rule.unit === "MONTH"
      ? "monthly"
      : rule.unit === "YEAR"
        ? "yearly"
        : null;
}

/** A repetition as it is stored on a task and sent by the interface. */
export const recurrenceRuleSchema = z
  .strictObject({
    unit: z.enum(RECURRENCE_UNITS),
    /** Every n units. */
    interval: z.number().int().min(1).max(RECURRENCE_MAX_INTERVAL),
    mode: z.enum(RECURRENCE_MODES),
    /** SCHEDULE + WEEK: the weekdays, at least one, each once. */
    weekdays: z.array(weekdaySchema).min(1).max(7).optional(),
    /** SCHEDULE + MONTH. */
    monthly: monthlySchema.optional(),
    /** SCHEDULE + YEAR: the day of the year, e.g. { month: 2, day: 29 }. */
    yearly: z
      .strictObject({
        month: z.number().int().min(1).max(12),
        day: z.number().int().min(1).max(31),
      })
      .optional(),
    /** Last day an occurrence may fall on. */
    endDate: calendarDateSchema.nullable().optional(),
  })
  .superRefine((rule, context) => {
    const wanted = requiredDetail(rule);
    for (const detail of ["weekdays", "monthly", "yearly"] as const) {
      if ((rule[detail] !== undefined) !== (detail === wanted)) {
        context.addIssue({
          code: "custom",
          path: [detail],
          message:
            detail === wanted
              ? `is required for ${rule.mode} + ${rule.unit}`
              : `is not allowed for ${rule.mode} + ${rule.unit}`,
        });
      }
    }
    if (rule.weekdays && new Set(rule.weekdays).size !== rule.weekdays.length) {
      context.addIssue({ code: "custom", path: ["weekdays"], message: "names a weekday twice" });
    }
    // 2028 is a leap year: 29 February is a day of the year, 30 February is not.
    if (rule.yearly && rule.yearly.day > daysInMonth(2028, rule.yearly.month)) {
      context.addIssue({ code: "custom", path: ["yearly"], message: "is not a day of the year" });
    }
  });
export type RecurrenceRule = z.infer<typeof recurrenceRuleSchema>;

/**
 * The period "every" periods after the one a due date belongs to. Periods are numbered months
 * (year * 12 + month - 1) or years; `dateIn` gives the date of the rule in a period.
 *
 * A due date belongs to the nearest date of the rule, the earlier one on a tie. So a due date
 * that was moved by hand across a month or year end still stands for the occurrence it came
 * from: "every month on the 31st", moved from 31 January to 1 February, goes on with
 * 28 February and not with 31 March.
 */
function periodAfter(
  own: number,
  from: string,
  every: number,
  dateIn: (period: number) => string,
): number {
  let nearest = own;
  let smallest = Infinity;
  for (const period of [own - 1, own, own + 1]) {
    const distance = Math.abs(daysBetween(from, dateIn(period)));
    if (distance < smallest) {
      nearest = period;
      smallest = distance;
    }
  }
  return nearest + every;
}

/** The step of a rule from a date, without looking at the end date. */
function step(rule: RecurrenceRule, from: string): string {
  const every = rule.interval;
  const schedule = rule.mode === "SCHEDULE";
  switch (rule.unit) {
    case "DAY":
      return addDays(from, every);
    case "WEEK": {
      const today = isoWeekday(from);
      const days = schedule && rule.weekdays ? [...rule.weekdays].sort((a, b) => a - b) : [today];
      // A later weekday of the same week comes first ...
      const later = days.find((weekday) => weekday > today);
      if (later !== undefined) return addDays(from, later - today);
      // ... otherwise the first weekday of the week "every" weeks on. Weeks start on Monday.
      const monday = addDays(from, 1 - today);
      return addDays(monday, 7 * every + ((days[0] ?? today) - 1));
    }
    case "MONTH": {
      const monthly = schedule ? rule.monthly : undefined;
      if (!monthly) {
        const { year, month } = shiftMonth(from, every);
        return clampedDay(year, month, parseDay(from).day);
      }
      const inMonth = (index: number) => {
        const year = Math.floor(index / 12);
        const month = (index % 12) + 1;
        return monthly.kind === "DAY"
          ? clampedDay(year, month, monthly.day)
          : nthWeekdayOfMonth(year, month, monthly.nth, monthly.weekday);
      };
      const start = parseDay(from);
      return inMonth(periodAfter(start.year * 12 + start.month - 1, from, every, inMonth));
    }
    case "YEAR": {
      const start = parseDay(from);
      const yearly = schedule ? rule.yearly : undefined;
      if (!yearly) return clampedDay(start.year + every, start.month, start.day);
      const inYear = (year: number) => clampedDay(year, yearly.month, yearly.day);
      return inYear(periodAfter(start.year, from, every, inYear));
    }
  }
}

/**
 * The date of the next occurrence, or null when the series has ended: after the end date of the
 * rule, or beyond the last date the calendar knows (9999-12-31).
 *
 * @param from SCHEDULE: the due date of the task that was checked off. COMPLETION: the day it
 *   was checked off.
 *
 * Examples:
 *   every month on the 31st, from 2027-01-31 → 2027-02-28, and from there → 2027-03-31
 *   every month on the 31st, due date moved to 2027-02-01 → 2027-02-28
 *   every week on Monday and Thursday, from Monday 2026-11-30 → Thursday 2026-12-03
 *   every 2 weeks after completion, checked off 2026-11-26 → 2026-12-10
 */
export function nextOccurrence(rule: RecurrenceRule, from: string): string | null {
  const next = step(rule, from);
  if (!isCalendarDate(next)) return null;
  return rule.endDate && next > rule.endDate ? null : next;
}

/** What a date offers for a rule: the defaults of the form (A5). */
export interface DatePatterns {
  /** 1 = Monday … 7 = Sunday. */
  readonly weekday: number;
  readonly dayOfMonth: number;
  /** 1 = January. */
  readonly month: number;
  /** Which one of its weekday in the month the date is: 1 … 5. */
  readonly nth: number;
  /** True when no later day of the month has the same weekday. */
  readonly lastOfMonth: boolean;
}

/** Example: datePatterns("2026-12-29") → Tuesday, the 29th, December, the 5th and last Tuesday. */
export function datePatterns(date: string): DatePatterns {
  const { year, month, day } = parseDay(date);
  return {
    weekday: isoWeekday(date),
    dayOfMonth: day,
    month,
    nth: Math.ceil(day / 7),
    lastOfMonth: day + 7 > daysInMonth(year, month),
  };
}

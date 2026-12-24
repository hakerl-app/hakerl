import { describe, expect, it } from "vitest";

import {
  addDays,
  clampedDay,
  daysInMonth,
  isoWeekday,
  nthWeekdayOfMonth,
  parseDay,
  shiftMonth,
} from "./calendar.js";
import {
  datePatterns,
  nextOccurrence,
  type RecurrenceRule,
  recurrenceRuleSchema,
} from "./recurrence.js";

/** The dates of a series: the start and the following occurrences. */
function series(rule: RecurrenceRule, start: string, count: number): (string | null)[] {
  const dates: (string | null)[] = [];
  let current: string | null = start;
  for (let index = 0; index < count && current; index += 1) {
    current = nextOccurrence(rule, current);
    dates.push(current);
  }
  return dates;
}

const schedule = (rule: Omit<RecurrenceRule, "mode">): RecurrenceRule => ({
  ...rule,
  mode: "SCHEDULE",
});
const afterCompletion = (unit: RecurrenceRule["unit"], interval = 1): RecurrenceRule => ({
  unit,
  interval,
  mode: "COMPLETION",
});

describe("daily (A5, SPEC 4.2)", () => {
  it("goes on every day or every n days, across months and years", () => {
    expect(series(schedule({ unit: "DAY", interval: 1 }), "2026-12-30", 3)).toEqual([
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
    expect(series(schedule({ unit: "DAY", interval: 3 }), "2028-02-26", 2)).toEqual([
      "2028-02-29",
      "2028-03-03",
    ]);
  });
});

describe("weekly with weekdays (A5, SPEC 4.2)", () => {
  // 30 November 2026 is a Monday.
  it("visits each named weekday in turn", () => {
    const rule = schedule({ unit: "WEEK", interval: 1, weekdays: [1, 4] });
    expect(series(rule, "2026-11-30", 4)).toEqual([
      "2026-12-03", // Thursday
      "2026-12-07", // Monday
      "2026-12-10",
      "2026-12-14",
    ]);
  });

  it("does not care about the order in which the weekdays are named", () => {
    const rule = schedule({ unit: "WEEK", interval: 1, weekdays: [5, 1, 3] });
    expect(series(rule, "2026-11-30", 3)).toEqual(["2026-12-02", "2026-12-04", "2026-12-07"]);
  });

  it("finishes the week first and then skips weeks for 'every n weeks'", () => {
    const rule = schedule({ unit: "WEEK", interval: 2, weekdays: [1, 4] });
    expect(series(rule, "2026-11-30", 4)).toEqual([
      "2026-12-03", // Thursday of the same week
      "2026-12-14", // Monday two weeks after 30 November
      "2026-12-17",
      "2026-12-28",
    ]);
  });

  it("treats Sunday as the last day of the week", () => {
    const rule = schedule({ unit: "WEEK", interval: 1, weekdays: [7, 1] });
    // From Monday 30 November: Sunday 6 December is in the same week, then Monday 7 December.
    expect(series(rule, "2026-11-30", 3)).toEqual(["2026-12-06", "2026-12-07", "2026-12-13"]);
    const everyThird = schedule({ unit: "WEEK", interval: 3, weekdays: [7] });
    expect(series(everyThird, "2026-12-06", 2)).toEqual(["2026-12-27", "2027-01-17"]);
  });

  it("finds its way back when the due date was moved to another weekday", () => {
    const rule = schedule({ unit: "WEEK", interval: 1, weekdays: [1] });
    // Moved by hand to Wednesday 2 December: the next Monday follows.
    expect(nextOccurrence(rule, "2026-12-02")).toBe("2026-12-07");
  });

  it("keeps a single weekday going week after week", () => {
    const rule = schedule({ unit: "WEEK", interval: 1, weekdays: [3] });
    expect(series(rule, "2026-12-30", 2)).toEqual(["2027-01-06", "2027-01-13"]);
  });
});

describe("monthly on a day of the month (A5, SPEC 4.2)", () => {
  it("uses the last day of the month when the day does not exist", () => {
    const rule = schedule({ unit: "MONTH", interval: 1, monthly: { kind: "DAY", day: 31 } });
    expect(series(rule, "2027-01-31", 5)).toEqual([
      "2027-02-28",
      "2027-03-31", // back on the 31st: the rule remembers the day, not the last date
      "2027-04-30",
      "2027-05-31",
      "2027-06-30",
    ]);
  });

  it("knows leap years", () => {
    const thirtieth = schedule({ unit: "MONTH", interval: 1, monthly: { kind: "DAY", day: 30 } });
    expect(series(thirtieth, "2028-01-30", 2)).toEqual(["2028-02-29", "2028-03-30"]);
    expect(series(thirtieth, "2027-01-30", 2)).toEqual(["2027-02-28", "2027-03-30"]);
  });

  it("crosses the year for 'every n months'", () => {
    const rule = schedule({ unit: "MONTH", interval: 3, monthly: { kind: "DAY", day: 15 } });
    expect(series(rule, "2026-11-15", 3)).toEqual(["2027-02-15", "2027-05-15", "2027-08-15"]);
    const yearAndAHalf = schedule({
      unit: "MONTH",
      interval: 18,
      monthly: { kind: "DAY", day: 31 },
    });
    expect(series(yearAndAHalf, "2026-08-31", 2)).toEqual(["2028-02-29", "2029-08-31"]);
  });

  it("goes to the named day also when the due date was moved", () => {
    const rule = schedule({ unit: "MONTH", interval: 1, monthly: { kind: "DAY", day: 15 } });
    expect(nextOccurrence(rule, "2026-12-03")).toBe("2027-01-15");
  });
});

describe("a due date moved by hand counts as the nearest date of the plan (A5)", () => {
  const monthly = (interval: number, day: number) =>
    schedule({ unit: "MONTH", interval, monthly: { kind: "DAY", day } });
  const yearly = (month: number, day: number) =>
    schedule({ unit: "YEAR", interval: 1, yearly: { month, day } });

  it("skips no month when the due date slips past the end of the month", () => {
    // Due on Sunday 31 January, moved to Monday 1 February: February still gets its date.
    expect(nextOccurrence(monthly(1, 31), "2027-02-01")).toBe("2027-02-28");
    const lastFriday = schedule({
      unit: "MONTH",
      interval: 1,
      monthly: { kind: "NTH_WEEKDAY", nth: -1, weekday: 5 },
    });
    expect(nextOccurrence(lastFriday, "2027-02-01")).toBe("2027-02-26");
  });

  it("skips no year when the due date slips past the end of the year", () => {
    expect(nextOccurrence(yearly(12, 31), "2027-01-04")).toBe("2027-12-31");
  });

  it("keeps the rhythm of 'every n months'", () => {
    // Quarter ends: 31 December moved to 4 January goes on with 31 March, not 30 April.
    expect(series(monthly(3, 31), "2027-01-04", 3)).toEqual([
      "2027-03-31",
      "2027-06-30",
      "2027-09-30",
    ]);
  });

  it("does not bring back the date that was done early", () => {
    // Due on Monday 1 February, done on the Friday before by moving the due date.
    expect(nextOccurrence(monthly(1, 1), "2027-01-29")).toBe("2027-03-01");
    expect(nextOccurrence(yearly(1, 1), "2026-12-30")).toBe("2028-01-01");
  });

  it("takes the earlier date when the due date lies exactly between two", () => {
    // 15 April and 15 May are both 15 days from 30 April.
    expect(nextOccurrence(monthly(1, 15), "2027-04-30")).toBe("2027-05-15");
    // One day later the date of May is nearer.
    expect(nextOccurrence(monthly(1, 15), "2027-05-01")).toBe("2027-06-15");
  });

  it("changes nothing for a due date that is a date of the plan", () => {
    for (let month = 1; month <= 12; month += 1) {
      const from = clampedDay(2027, month, 31);
      const { year, month: nextMonth } = shiftMonth(from, 1);
      expect(nextOccurrence(monthly(1, 31), from)).toBe(clampedDay(year, nextMonth, 31));
    }
  });
});

describe("the end of the calendar (A5)", () => {
  it("ends the series instead of leaving the calendar", () => {
    expect(nextOccurrence(schedule({ unit: "DAY", interval: 1 }), "9999-12-31")).toBeNull();
    expect(
      nextOccurrence(schedule({ unit: "WEEK", interval: 1, weekdays: [1] }), "9999-12-27"),
    ).toBeNull();
    expect(
      nextOccurrence(
        schedule({ unit: "MONTH", interval: 1, monthly: { kind: "DAY", day: 15 } }),
        "9999-12-15",
      ),
    ).toBeNull();
    expect(
      nextOccurrence(
        schedule({
          unit: "MONTH",
          interval: 1,
          monthly: { kind: "NTH_WEEKDAY", nth: 2, weekday: 2 },
        }),
        "9999-12-14",
      ),
    ).toBeNull();
    expect(
      nextOccurrence(
        schedule({ unit: "YEAR", interval: 999, yearly: { month: 6, day: 1 } }),
        "9001-06-01",
      ),
    ).toBeNull();
    expect(
      nextOccurrence({ unit: "MONTH", interval: 1, mode: "COMPLETION" }, "9999-12-01"),
    ).toBeNull();
    expect(
      nextOccurrence({ unit: "YEAR", interval: 1, mode: "COMPLETION" }, "9999-03-01"),
    ).toBeNull();
  });

  it("still reaches the last day", () => {
    expect(nextOccurrence(schedule({ unit: "DAY", interval: 1 }), "9999-12-30")).toBe("9999-12-31");
    expect(
      nextOccurrence(
        schedule({ unit: "YEAR", interval: 1, yearly: { month: 12, day: 31 } }),
        "9998-12-31",
      ),
    ).toBe("9999-12-31");
  });
});

describe("monthly on the n-th weekday (A5, SPEC 4.2)", () => {
  it("finds the second Tuesday", () => {
    const rule = schedule({
      unit: "MONTH",
      interval: 1,
      monthly: { kind: "NTH_WEEKDAY", nth: 2, weekday: 2 },
    });
    expect(series(rule, "2026-12-08", 3)).toEqual(["2027-01-12", "2027-02-09", "2027-03-09"]);
  });

  it("finds the last Friday, whether the month has four or five", () => {
    const rule = schedule({
      unit: "MONTH",
      interval: 1,
      monthly: { kind: "NTH_WEEKDAY", nth: -1, weekday: 5 },
    });
    expect(series(rule, "2026-11-27", 4)).toEqual([
      "2026-12-25",
      "2027-01-29",
      "2027-02-26",
      "2027-03-26",
    ]);
  });

  it("finds the first and the fourth weekday when the month starts on that weekday", () => {
    // 1 February 2027 is a Monday.
    expect(nthWeekdayOfMonth(2027, 2, 1, 1)).toBe("2027-02-01");
    expect(nthWeekdayOfMonth(2027, 2, 4, 1)).toBe("2027-02-22");
    expect(nthWeekdayOfMonth(2027, 2, -1, 1)).toBe("2027-02-22");
    expect(nthWeekdayOfMonth(2027, 2, 1, 7)).toBe("2027-02-07");
    expect(nthWeekdayOfMonth(2027, 2, -1, 7)).toBe("2027-02-28");
  });

  it("skips months for 'every n months'", () => {
    const rule = schedule({
      unit: "MONTH",
      interval: 2,
      monthly: { kind: "NTH_WEEKDAY", nth: 1, weekday: 1 },
    });
    expect(series(rule, "2026-12-07", 2)).toEqual(["2027-02-01", "2027-04-05"]);
  });
});

describe("yearly (A5, SPEC 4.2)", () => {
  it("returns on the same day of the year", () => {
    const rule = schedule({ unit: "YEAR", interval: 1, yearly: { month: 12, day: 31 } });
    expect(series(rule, "2026-12-31", 2)).toEqual(["2027-12-31", "2028-12-31"]);
  });

  it("uses 28 February for 29 February outside leap years, and returns to the 29th", () => {
    const rule = schedule({ unit: "YEAR", interval: 1, yearly: { month: 2, day: 29 } });
    expect(series(rule, "2028-02-29", 5)).toEqual([
      "2029-02-28",
      "2030-02-28",
      "2031-02-28",
      "2032-02-29",
      "2033-02-28",
    ]);
    const everyFourth = schedule({ unit: "YEAR", interval: 4, yearly: { month: 2, day: 29 } });
    expect(series(everyFourth, "2028-02-29", 2)).toEqual(["2032-02-29", "2036-02-29"]);
  });
});

describe("after completion: plain units from the day of checking off (A5, SPEC 4.2)", () => {
  it("adds days, weeks, months and years to the day the task was done", () => {
    expect(nextOccurrence(afterCompletion("DAY", 3), "2026-11-26")).toBe("2026-11-29");
    expect(nextOccurrence(afterCompletion("WEEK", 2), "2026-11-26")).toBe("2026-12-10");
    expect(nextOccurrence(afterCompletion("MONTH"), "2026-11-26")).toBe("2026-12-26");
    expect(nextOccurrence(afterCompletion("YEAR"), "2026-11-26")).toBe("2027-11-26");
  });

  it("ends a month or a February on its last day", () => {
    expect(nextOccurrence(afterCompletion("MONTH"), "2027-01-31")).toBe("2027-02-28");
    expect(nextOccurrence(afterCompletion("MONTH", 2), "2026-12-31")).toBe("2027-02-28");
    expect(nextOccurrence(afterCompletion("YEAR"), "2028-02-29")).toBe("2029-02-28");
  });

  it("differs from the schedule: a late completion moves the whole series", () => {
    const weekly = schedule({ unit: "WEEK", interval: 1, weekdays: [1] });
    // Due Monday 30 November, done on Thursday 3 December.
    expect(nextOccurrence(weekly, "2026-11-30")).toBe("2026-12-07");
    expect(nextOccurrence(afterCompletion("WEEK"), "2026-12-03")).toBe("2026-12-10");
  });
});

describe("end date (A5, SPEC 4.2)", () => {
  const rule = (endDate: string): RecurrenceRule => ({
    ...schedule({ unit: "WEEK", interval: 1, weekdays: [1] }),
    endDate,
  });

  it("allows an occurrence on the end date and none after it", () => {
    expect(nextOccurrence(rule("2026-12-07"), "2026-11-30")).toBe("2026-12-07");
    expect(nextOccurrence(rule("2026-12-06"), "2026-11-30")).toBeNull();
    expect(series(rule("2026-12-20"), "2026-11-30", 5)).toEqual(["2026-12-07", "2026-12-14", null]);
  });

  it("means no limit when it is null or missing", () => {
    const open = { ...schedule({ unit: "DAY", interval: 1 }), endDate: null };
    expect(nextOccurrence(open, "2099-12-31")).toBe("2100-01-01");
  });
});

describe("every rule, many dates: the next occurrence is sound", () => {
  // A small deterministic generator, so that a failure can be reproduced.
  let seed = 20261126;
  const random = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };
  const randomDate = () => addDays("2024-01-01", random(3000));
  const pick = <T>(values: readonly T[]): T => values[random(values.length)] as T;

  function randomRule(): RecurrenceRule {
    const interval = 1 + random(pick([1, 4, 30]));
    if (random(4) === 0) return afterCompletion(pick(["DAY", "WEEK", "MONTH", "YEAR"]), interval);
    switch (pick(["DAY", "WEEK", "MONTH", "MONTH", "YEAR"] as const)) {
      case "DAY":
        return schedule({ unit: "DAY", interval });
      case "WEEK": {
        const weekdays = [1, 2, 3, 4, 5, 6, 7].filter(() => random(3) === 0);
        return schedule({
          unit: "WEEK",
          interval,
          weekdays: weekdays.length ? weekdays : [1 + random(7)],
        });
      }
      case "MONTH":
        return random(2) === 0
          ? schedule({ unit: "MONTH", interval, monthly: { kind: "DAY", day: 1 + random(31) } })
          : schedule({
              unit: "MONTH",
              interval,
              monthly: {
                kind: "NTH_WEEKDAY",
                nth: pick([1, 2, 3, 4, -1] as const),
                weekday: 1 + random(7),
              },
            });
      case "YEAR": {
        const month = 1 + random(12);
        return schedule({
          unit: "YEAR",
          interval,
          yearly: { month, day: 1 + random(daysInMonth(2028, month)) },
        });
      }
    }
  }

  it("lies after the start, is a real date and matches the rule", () => {
    for (let round = 0; round < 4000; round += 1) {
      const rule = recurrenceRuleSchema.parse(randomRule());
      const from = randomDate();
      const next = nextOccurrence(rule, from);
      const context = `${JSON.stringify(rule)} from ${from} gave ${String(next)}`;
      if (next === null) throw new Error(`No end date, yet the series ended: ${context}`);

      expect(next > from, context).toBe(true);
      const { year, month, day } = parseDay(next);
      expect(day >= 1 && day <= daysInMonth(year, month), context).toBe(true);
      // The step is never longer than "every n" units plus one unit of slack.
      const unitDays = { DAY: 1, WEEK: 7, MONTH: 31, YEAR: 366 }[rule.unit];
      expect(next <= addDays(from, (rule.interval + 1) * unitDays), context).toBe(true);

      if (rule.weekdays) expect(rule.weekdays, context).toContain(isoWeekday(next));
      if (rule.monthly?.kind === "DAY") {
        expect(day, context).toBe(Math.min(rule.monthly.day, daysInMonth(year, month)));
      }
      if (rule.monthly?.kind === "NTH_WEEKDAY") {
        expect(isoWeekday(next), context).toBe(rule.monthly.weekday);
        const nth = rule.monthly.nth;
        if (nth === -1) expect(day + 7 > daysInMonth(year, month), context).toBe(true);
        else expect(Math.ceil(day / 7), context).toBe(nth);
      }
      if (rule.yearly) {
        expect(month, context).toBe(rule.yearly.month);
        expect(day, context).toBe(Math.min(rule.yearly.day, daysInMonth(year, month)));
        // The due date belongs to the nearest date of the rule: last, this or next year.
        expect(Math.abs(year - parseDay(from).year - rule.interval), context).toBeLessThanOrEqual(
          1,
        );
      }
    }
  });

  it("goes on the same way when a monthly or yearly due date was moved by up to a week", () => {
    let checked = 0;
    while (checked < 1500) {
      const rule = randomRule();
      if (rule.mode !== "SCHEDULE" || (rule.unit !== "MONTH" && rule.unit !== "YEAR")) continue;
      checked += 1;
      // A date of the plan, and the date the plan has after it.
      const planned = nextOccurrence(rule, randomDate());
      if (planned === null) throw new Error("No end date, yet the series ended");
      const after = nextOccurrence(rule, planned);
      for (let shift = -7; shift <= 7; shift += 1) {
        const moved = addDays(planned, shift);
        expect(nextOccurrence(rule, moved), `${JSON.stringify(rule)} moved to ${moved}`).toBe(
          after,
        );
      }
    }
  });

  it("never stands still or goes back, however long the series runs", () => {
    for (let round = 0; round < 300; round += 1) {
      const rule = randomRule();
      let current = randomDate();
      for (let stepIndex = 0; stepIndex < 40; stepIndex += 1) {
        const next = nextOccurrence(rule, current);
        if (next === null || next <= current) {
          throw new Error(`${JSON.stringify(rule)}: ${current} → ${String(next)}`);
        }
        current = next;
      }
    }
  });
});

describe("recurrenceRuleSchema (A5)", () => {
  const valid: RecurrenceRule[] = [
    { unit: "DAY", interval: 1, mode: "SCHEDULE" },
    { unit: "WEEK", interval: 2, mode: "SCHEDULE", weekdays: [1, 4] },
    { unit: "MONTH", interval: 1, mode: "SCHEDULE", monthly: { kind: "DAY", day: 31 } },
    {
      unit: "MONTH",
      interval: 1,
      mode: "SCHEDULE",
      monthly: { kind: "NTH_WEEKDAY", nth: -1, weekday: 5 },
    },
    { unit: "YEAR", interval: 1, mode: "SCHEDULE", yearly: { month: 2, day: 29 } },
    { unit: "MONTH", interval: 3, mode: "COMPLETION" },
    { unit: "WEEK", interval: 1, mode: "COMPLETION", endDate: "2027-12-31" },
    { unit: "DAY", interval: 999, mode: "COMPLETION", endDate: null },
  ];
  it.each(valid)("accepts %j", (rule) => {
    expect(recurrenceRuleSchema.parse(rule)).toEqual(rule);
  });

  const invalid: unknown[] = [
    { unit: "DAY", interval: 0, mode: "SCHEDULE" },
    { unit: "DAY", interval: 1000, mode: "SCHEDULE" },
    { unit: "DAY", interval: 1.5, mode: "SCHEDULE" },
    { unit: "HOUR", interval: 1, mode: "SCHEDULE" },
    { unit: "DAY", interval: 1, mode: "SOMETIMES" },
    { unit: "DAY", interval: 1 },
    // A schedule needs its detail.
    { unit: "WEEK", interval: 1, mode: "SCHEDULE" },
    { unit: "MONTH", interval: 1, mode: "SCHEDULE" },
    { unit: "YEAR", interval: 1, mode: "SCHEDULE" },
    { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [] },
    { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1, 1] },
    { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [0] },
    { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [8] },
    { unit: "MONTH", interval: 1, mode: "SCHEDULE", monthly: { kind: "DAY", day: 32 } },
    { unit: "MONTH", interval: 1, mode: "SCHEDULE", monthly: { kind: "DAY", day: 0 } },
    {
      unit: "MONTH",
      interval: 1,
      mode: "SCHEDULE",
      monthly: { kind: "NTH_WEEKDAY", nth: 5, weekday: 1 },
    },
    { unit: "YEAR", interval: 1, mode: "SCHEDULE", yearly: { month: 2, day: 30 } },
    { unit: "YEAR", interval: 1, mode: "SCHEDULE", yearly: { month: 13, day: 1 } },
    { unit: "YEAR", interval: 1, mode: "SCHEDULE", yearly: { month: 4, day: 31 } },
    // A detail of another unit, or any detail after completion, is refused.
    { unit: "DAY", interval: 1, mode: "SCHEDULE", weekdays: [1] },
    {
      unit: "WEEK",
      interval: 1,
      mode: "SCHEDULE",
      weekdays: [1],
      monthly: { kind: "DAY", day: 1 },
    },
    { unit: "WEEK", interval: 1, mode: "COMPLETION", weekdays: [1] },
    { unit: "MONTH", interval: 1, mode: "COMPLETION", monthly: { kind: "DAY", day: 15 } },
    { unit: "YEAR", interval: 1, mode: "COMPLETION", yearly: { month: 1, day: 1 } },
    { unit: "DAY", interval: 1, mode: "SCHEDULE", endDate: "2027-02-30" },
    { unit: "DAY", interval: 1, mode: "SCHEDULE", until: "2027-01-01" },
  ];
  it.each(invalid)("refuses %j", (rule) => {
    expect(recurrenceRuleSchema.safeParse(rule).success).toBe(false);
  });
});

describe("datePatterns: what a due date offers for a rule (A5)", () => {
  it("names weekday, day, month and the place of the weekday in the month", () => {
    // 8 December 2026 is the second Tuesday.
    expect(datePatterns("2026-12-08")).toEqual({
      weekday: 2,
      dayOfMonth: 8,
      month: 12,
      nth: 2,
      lastOfMonth: false,
    });
    // 29 December 2026 is the fifth and last Tuesday.
    expect(datePatterns("2026-12-29")).toMatchObject({ nth: 5, lastOfMonth: true });
    // 22 February 2027 is the fourth and last Monday.
    expect(datePatterns("2027-02-22")).toMatchObject({ weekday: 1, nth: 4, lastOfMonth: true });
    expect(datePatterns("2027-02-21")).toMatchObject({ weekday: 7, nth: 3, lastOfMonth: false });
  });
});

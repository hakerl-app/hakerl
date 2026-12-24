import { addDays, isCalendarDate } from "@hakerl/shared";

/** The periods to choose from; "own" has two dates. */
export const PERIODS = ["month", "lastMonth", "year", "lastYear", "own"] as const;
export type PeriodName = (typeof PERIODS)[number];

export interface Period {
  readonly from: string;
  readonly to: string;
}

const lastDayOf = (month: string): string => {
  const [year = 0, number = 0] = month.split("-").map(Number);
  const next =
    number === 12
      ? `${String(year + 1)}-01-01`
      : `${String(year)}-${String(number + 1).padStart(2, "0")}-01`;
  return addDays(next, -1);
};

/** The days of a named period, seen from today; whole months and years. */
export function periodOf(name: Exclude<PeriodName, "own">, today: string): Period {
  const month = today.slice(0, 7);
  const year = Number(today.slice(0, 4));
  switch (name) {
    case "month":
      return { from: `${month}-01`, to: lastDayOf(month) };
    case "lastMonth": {
      const last = addDays(`${month}-01`, -1).slice(0, 7);
      return { from: `${last}-01`, to: lastDayOf(last) };
    }
    case "year":
      return { from: `${String(year)}-01-01`, to: `${String(year)}-12-31` };
    case "lastYear":
      return { from: `${String(year - 1)}-01-01`, to: `${String(year - 1)}-12-31` };
  }
}

/** The name of a period, or "own" when its days are no whole month or year seen from today. */
export function nameOf(period: Period, today: string): PeriodName {
  const named = PERIODS.find((name) => {
    if (name === "own") return false;
    const days = periodOf(name, today);
    return days.from === period.from && days.to === period.to;
  });
  return named ?? "own";
}

/** Reads the period of an address; anything unreadable is this month. */
export function readPeriod(from: string | null, to: string | null, today: string): Period {
  return from && to && isCalendarDate(from) && isCalendarDate(to)
    ? { from, to }
    : periodOf("month", today);
}

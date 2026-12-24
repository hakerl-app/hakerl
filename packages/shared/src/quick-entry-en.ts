import { addDays } from "./calendar.js";
import { isCalendarDate } from "./due.js";
import {
  type DayMatch,
  nextDate,
  nextMonday,
  nextWeekday,
  parseTime,
  type TimeMatch,
  type Token,
  type Vocabulary,
} from "./quick-entry-words.js";

// Quick entry in English (B4, J8): the same rules as in German, with English words, e.g.
// "tomorrow 9am send offer #ClientX !high".

const WEEKDAYS: Record<string, number> = {
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  sunday: 7,
};
/** Short names only after "on", "by", "next" …: "sat", "sun" and "wed" are words of their own. */
const SHORT_WEEKDAYS: Record<string, number> = {
  mon: 1,
  tue: 2,
  tues: 2,
  wed: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  fri: 5,
  sat: 6,
  sun: 7,
};
const MONTHS: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};
/** Months that are verbs too: before a number only with a capital letter ("May 5"). */
const VERB_MONTHS = new Set(["may", "march"]);
const COUNTS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fourteen: 14,
};
const DAY_PARTS: Record<string, string> = {
  morning: "08:00",
  noon: "12:00",
  midday: "12:00",
  afternoon: "15:00",
  evening: "18:00",
  night: "20:00",
};
const DAY_LEADS = new Set(["on", "by", "until", "till", "due"]);
/** After these words a weekday or "today" is a noun, a name or a habit, not a day. */
const NOT_A_DAY_AFTER = new Set([
  "a",
  "all",
  "any",
  "black",
  "each",
  "every",
  "good",
  "last",
  "mr",
  "mrs",
  "ms",
  "per",
  "the",
]);
/** After "at" a number with one of these words is an amount, not a time. */
const AMOUNTS = new Set([
  "%",
  "percent",
  "day",
  "days",
  "week",
  "weeks",
  "month",
  "months",
  "year",
  "years",
  "hour",
  "hours",
  "minute",
  "minutes",
  "euro",
  "euros",
  "eur",
  "€",
  "dollars",
  "pounds",
  "people",
  "places",
  "points",
  "degrees",
  "times",
  "pieces",
]);

function matchDay(tokens: readonly Token[], index: number, today: string): DayMatch | null {
  const word = (offset: number) => tokens[index + offset]?.word ?? "";
  const previous = tokens[index - 1]?.word ?? "";
  const lead = word(0) === "due" && DAY_LEADS.has(word(1)) ? 2 : DAY_LEADS.has(word(0)) ? 1 : 0;
  const at = (offset: number) => word(lead + offset);
  const result = (take: number, date: string | null): DayMatch | null =>
    date === null ? null : { take: lead + take, date };
  const first = at(0);
  if (first === "") return null;
  if (lead === 0 && NOT_A_DAY_AFTER.has(previous)) return null;

  if (first === "today" || first === "tonight") return result(1, today);
  if (first === "tomorrow") return result(1, addDays(today, 1));
  // "the day after tomorrow", "the week after next".
  const article = first === "the" ? 1 : 0;
  if (at(article) === "day" && at(article + 1) === "after" && at(article + 2) === "tomorrow") {
    return result(article + 3, addDays(today, 2));
  }
  if (at(article) === "week" && at(article + 1) === "after" && at(article + 2) === "next") {
    return result(article + 3, addDays(nextMonday(today), 7));
  }
  // "this morning", "this afternoon": today, and the part of the day says when.
  if (first === "this" && DAY_PARTS[at(1)] !== undefined) return result(1, today);
  if (first === "next" && at(1) === "week") {
    const weekday = WEEKDAYS[at(2)];
    if (weekday !== undefined) return result(3, addDays(nextMonday(today), weekday - 1));
    return result(2, nextMonday(today));
  }
  // "this Friday" is the coming one, "next Friday" the one of next week.
  const named = first === "this" || first === "next" ? 1 : 0;
  const weekday =
    WEEKDAYS[at(named)] ?? (lead > 0 || named > 0 ? SHORT_WEEKDAYS[at(named)] : undefined);
  if (weekday !== undefined) {
    const ofNextWeek = addDays(nextMonday(today), weekday - 1);
    if (at(named + 1) === "next" && at(named + 2) === "week") return result(named + 3, ofNextWeek);
    return result(named + 1, first === "next" ? ofNextWeek : nextWeekday(today, weekday));
  }

  // "in 3 days", "in a week", "in two weeks".
  if (first === "in" && lead === 0) {
    const count = /^\d{1,3}$/.test(at(1)) ? Number(at(1)) : COUNTS[at(1)];
    if (count !== undefined && /^days?$/.test(at(2))) return result(3, addDays(today, count));
    if (count !== undefined && /^weeks?$/.test(at(2))) return result(3, addDays(today, 7 * count));
  }

  const dayNumber = (text: string) => /^(\d{1,2})(?:st|nd|rd|th)?\.?$/.exec(text)?.[1];
  const monthAt = (offset: number) => MONTHS[at(offset).replace(/\.$/, "")];
  const yearAt = (offset: number) => {
    const year = /^(\d{4})\.?$/.exec(at(offset))?.[1];
    return year === undefined ? undefined : Number(year);
  };
  // "12 December", "12th of December 2027".
  const day = dayNumber(first);
  const of = at(1) === "of" ? 1 : 0;
  const month = monthAt(1 + of);
  if (day !== undefined && month !== undefined) {
    const year = yearAt(2 + of);
    return result(2 + of + (year === undefined ? 0 : 1), nextDate(today, month, Number(day), year));
  }
  // "December 12", "Dec 12th, 2027".
  const monthFirst = monthAt(0);
  const dayAfter = dayNumber(at(1));
  if (monthFirst !== undefined && dayAfter !== undefined) {
    const capital = /^\p{Lu}/u.test(tokens[index + lead]?.text ?? "");
    if (capital || lead > 0 || !VERB_MONTHS.has(first)) {
      const year = yearAt(2);
      return result(
        year === undefined ? 2 : 3,
        nextDate(today, monthFirst, Number(dayAfter), year),
      );
    }
  }
  // "2026-12-24".
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(first);
  if (iso) return result(1, isCalendarDate(first) ? first : null);
  // "24.12.", "24.12.2026": nobody writes the month first with dots.
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})?$/.exec(first);
  if (dotted) {
    const year = dotted[3] === undefined ? undefined : Number(dotted[3]);
    return result(1, nextDate(today, Number(dotted[2]), Number(dotted[1]), year));
  }
  // "24/12/2026", "by 12/24": only when one number can be no month, so that both ways of
  // writing it are right; without a year only after "on", "by" … ("24/7" is no day).
  const slashed = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(first);
  if (slashed && first !== "24/7" && (lead > 0 || slashed[3] !== undefined)) {
    const [a, b] = [Number(slashed[1]), Number(slashed[2])];
    const year = slashed[3] === undefined ? undefined : Number(slashed[3]);
    if (a > 12 || a === b) return result(1, nextDate(today, b, a, year));
    if (b > 12) return result(1, nextDate(today, a, b, year));
  }
  return null;
}

/** A time starting at token `index`: "at 9", "9am", "2:30 pm", "14:00", "9 o'clock", "at noon". */
function matchTime(tokens: readonly Token[], index: number): TimeMatch | null {
  const word = (offset: number) => tokens[index + offset]?.word ?? "";
  const lead = ["at", "by", "until", "till", "around", "from"].includes(word(0)) ? 1 : 0;
  const first = word(lead);
  if (lead > 0 && (first === "noon" || first === "midday")) return { take: 2, time: "12:00" };
  const next = word(lead + 1);
  // "9am", "2.30pm", "9 am", "2:30 p.m."
  const half = /^([ap])\.?m$/;
  const glued = /^(\d{1,2}(?:[:.]\d{2})?)([ap])\.?m$/.exec(first);
  const apart = /^\d{1,2}(?:[:.]\d{2})?$/.test(first) ? half.exec(next) : null;
  if (glued || apart) {
    const typed = glued ? `${glued[1] ?? ""}${glued[2] ?? ""}m` : `${first}${apart?.[1] ?? ""}m`;
    const time = parseTime(typed);
    return time ? { take: lead + (glued ? 1 : 2), time } : null;
  }
  // The dot at the end of a sentence is the sentence's.
  const value = first.replace(/^(\d{1,2}(?::\d{2})?)\.$/, "$1");
  if (!/^\d{1,2}(:\d{2})?$/.test(value)) return null;
  const clock = /^o['’]clock$/.test(next);
  // A number alone is a time only after "at"; "14:00" is one anyway.
  if (!value.includes(":") && !clock && word(0) !== "at") return null;
  if (!clock && AMOUNTS.has(next)) return null;
  const time = parseTime(value);
  if (time === null) return null;
  // "at 3" and "3 o'clock" are after noon: nobody plans for three in the night.
  const hour = Number(time.slice(0, 2));
  const spoken = !value.includes(":") && hour >= 1 && hour <= 6;
  return {
    take: lead + 1 + (clock ? 1 : 0),
    time: spoken ? `${String(hour + 12)}:00` : time,
  };
}

export const ENGLISH: Vocabulary = { dayParts: DAY_PARTS, matchDay, matchTime };

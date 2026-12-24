import { addDays } from "./calendar.js";
import { DEFAULT_LANGUAGE, type Language } from "./language.js";
import { ENGLISH } from "./quick-entry-en.js";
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
import type { TaskPriority } from "./tasks.js";

// Quick entry (B4, spec 4.12): one line, e.g. "morgen 9 Uhr Angebot schicken
// #KundeX !hoch". Fixed rules, no AI: a day, a time of day, "#Projekt", "@Person" and
// "!Priorität" are found at word boundaries and taken out of the title. What is not found
// stays in the title. The words are those of the language of the interface (J8): German here,
// English in quick-entry-en.ts. Pure: today, the time now, the projects and the people are given.

export { parseTime } from "./quick-entry-words.js";

/** What the line is read against. */
export interface QuickEntryContext {
  /** The language of the interface, whose words are read; German without it. */
  readonly language?: Language;
  /** Today on the clocks of the user ("YYYY-MM-DD"). */
  readonly today: string;
  /** The time now on the clocks of the user ("HH:MM"); a time without a day after it is today. */
  readonly now?: string;
  /** The projects "#" may name: those the user may write into. */
  readonly projects?: readonly { readonly id: string; readonly name: string }[];
  /** The people "@" may name: those with access to where the task goes. */
  readonly people?: readonly { readonly id: string; readonly name: string }[];
  /**
   * Parts the user has turned down, by their text as found ("morgen", "am Freitag",
   * "#kunden"): they stay in the title, all their words.
   */
  readonly keep?: readonly string[];
}

/**
 * A part of the line that was understood. `start` and `end` count in the line as it was
 * given, written in its composed form (`text.normalize("NFC")`).
 */
export type QuickPart = {
  /** The words as they stand in the line. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
} & (
  | { readonly kind: "day"; readonly date: string }
  | { readonly kind: "time"; readonly time: string }
  | { readonly kind: "project"; readonly id: string; readonly name: string }
  | { readonly kind: "person"; readonly id: string; readonly name: string }
  | { readonly kind: "priority"; readonly priority: TaskPriority }
);

/** The line read: the title without the parts, and what the parts say. */
export interface QuickEntry {
  readonly title: string;
  /** Day and time; a time without a day falls on today, or tomorrow when it is past. */
  readonly due: { readonly date: string; readonly time: string | null } | null;
  readonly projectId: string | null;
  readonly assigneeIds: readonly string[];
  readonly priority: TaskPriority | null;
  /** In the order of the line. */
  readonly parts: readonly QuickPart[];
}

const WEEKDAYS: Record<string, number> = {
  montag: 1,
  dienstag: 2,
  mittwoch: 3,
  donnerstag: 4,
  freitag: 5,
  samstag: 6,
  sonnabend: 6,
  sonntag: 7,
};
/** Short names only after "am": "Fr." is also "Frau", "so" and "do" are words of their own. */
const SHORT_WEEKDAYS: Record<string, number> = { mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6, so: 7 };
const MONTHS: Record<string, number> = {
  januar: 1,
  jan: 1,
  jänner: 1,
  februar: 2,
  feb: 2,
  märz: 3,
  mär: 3,
  april: 4,
  apr: 4,
  mai: 5,
  juni: 6,
  jun: 6,
  juli: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  november: 11,
  nov: 11,
  dezember: 12,
  dez: 12,
};
/** In both languages: "!" already says that a priority is meant. */
const PRIORITIES: Record<string, TaskPriority> = {
  hoch: "HIGH",
  dringend: "HIGH",
  wichtig: "HIGH",
  mittel: "MEDIUM",
  niedrig: "LOW",
  high: "HIGH",
  urgent: "HIGH",
  important: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
};
const COUNTS: Record<string, number> = {
  ein: 1,
  eine: 1,
  einem: 1,
  einer: 1,
  zwei: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  zwölf: 12,
  vierzehn: 14,
};
/** A part of the day after a day ("morgen früh", "heute Abend") gives a time. */
const DAY_PARTS: Record<string, string> = {
  früh: "08:00",
  morgen: "08:00",
  morgens: "08:00",
  vormittag: "10:00",
  vormittags: "10:00",
  mittag: "12:00",
  mittags: "12:00",
  nachmittag: "15:00",
  nachmittags: "15:00",
  abend: "18:00",
  abends: "18:00",
};
/** Parts of the day after noon: an hour before 12 with them is in the afternoon or evening. */
const LATER_PARTS = new Set([
  "nachmittag",
  "nachmittags",
  "abend",
  "abends",
  "afternoon",
  "evening",
  "night",
]);
/** Around noon: an hour from 1 to 5 with them is after noon ("mittags um 1"). */
const NOON_PARTS = new Set(["mittag", "mittags", "noon", "midday"]);

/** "abends um 7": 19:00, "mittags um 1": 13:00; else the time as it is typed. */
function afternoon(daypart: string, time: string): string {
  const hour = Number(time.slice(0, 2));
  const later =
    (LATER_PARTS.has(daypart) && hour >= 1 && hour <= 11) ||
    (NOON_PARTS.has(daypart) && hour >= 1 && hour <= 5);
  return later ? `${String(hour + 12).padStart(2, "0")}${time.slice(2)}` : time;
}

/** After these words "Morgen" and a weekday are nouns or names, not a day. */
const NOT_A_DAY_AFTER = new Set([
  "am",
  "jeden",
  "jedem",
  "guten",
  "schönen",
  "einen",
  "den",
  "dem",
  "heute",
  "herr",
  "herrn",
  "frau",
  "fr",
  "hr",
  "familie",
]);
/** After "um" a number with one of these words is an amount, not a time. */
const AMOUNTS = new Set([
  "%",
  "prozent",
  "tag",
  "tage",
  "tagen",
  "woche",
  "wochen",
  "monat",
  "monate",
  "monaten",
  "jahr",
  "jahre",
  "jahren",
  "stunde",
  "stunden",
  "minute",
  "minuten",
  "euro",
  "eur",
  "€",
  "stück",
  "personen",
  "leute",
  "mal",
  "plätze",
  "punkte",
  "grad",
]);

/** Names compared without case, spaces, signs, and with ä as ae and ß as ss. */
const key = (name: string) =>
  name
    .normalize("NFC")
    .toLocaleLowerCase("de")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}]/gu, "");

const OPENING = /^[([„"“»«']+/;
// A dot at the end belongs to the sentence, except after a digit: "12.12." and "12." keep it.
const CLOSING = /(?:[,;:!?)\]"“”«»'…]|(?<=\D)\.)+$/u;

function tokenize(text: string): Token[] {
  return [...text.matchAll(/\S+/g)].map((match) => {
    const raw = match[0];
    const before = OPENING.exec(raw)?.[0].length ?? 0;
    const rest = raw.slice(before);
    // "!!!" is a priority of its own; elsewhere "!" at the end belongs to the sentence.
    const inner = /^!+$/.test(rest) ? rest : rest.replace(CLOSING, "");
    const start = match.index + before;
    return {
      text: inner,
      word: inner.toLocaleLowerCase("de"),
      start,
      end: start + inner.length,
    };
  });
}

/** "nächste Woche", "kommende Woche": how many tokens, or 0. */
function nextWeekAt(word: (offset: number) => string, offset: number): number {
  return ["nächste", "kommende"].includes(word(offset)) && word(offset + 1) === "woche" ? 2 : 0;
}

/** A day starting at token `index`, with "am", "bis", "bis zum" or "zum" before it. */
function matchDay(tokens: readonly Token[], index: number, today: string): DayMatch | null {
  const word = (offset: number) => tokens[index + offset]?.word ?? "";
  const previous = tokens[index - 1]?.word ?? "";
  const lead =
    word(0) === "bis" && word(1) === "zum" ? 2 : ["am", "bis", "zum"].includes(word(0)) ? 1 : 0;
  const at = (offset: number) => word(lead + offset);
  const result = (take: number, date: string | null): DayMatch | null =>
    date === null ? null : { take: lead + take, date };
  const first = at(0);
  if (first === "") return null;

  // "morgen" after "am", "jeden", "guten" … is the noun; "heute Morgen" is today.
  if (lead === 0 && NOT_A_DAY_AFTER.has(previous) && first !== "heute") return null;
  if (lead === 0 || word(0) === "bis") {
    if (first === "heute") return result(1, today);
    if (first === "morgen") return result(1, addDays(today, 1));
    if (first === "übermorgen") return result(1, addDays(today, 2));
  }
  const week = nextWeekAt(at, 0);
  if (week > 0) {
    // "nächste Woche Freitag": that weekday of next week; else its Monday.
    const weekday = WEEKDAYS[at(week)];
    if (weekday !== undefined) return result(week + 1, addDays(nextMonday(today), weekday - 1));
    return result(week, nextMonday(today));
  }
  if (first === "übernächste" && at(1) === "woche") {
    return result(2, addDays(nextMonday(today), 7));
  }
  // "nächsten Freitag" and "diesen Freitag" are the coming Friday, "übernächsten" the one after.
  const named = ["nächsten", "kommenden", "diesen", "übernächsten"].includes(first) ? 1 : 0;
  const name = at(named);
  const weekday =
    WEEKDAYS[name] ?? (word(0) === "am" && named === 0 ? SHORT_WEEKDAYS[name] : undefined);
  if (weekday !== undefined) {
    const coming = nextWeekday(today, weekday);
    // "Dienstag nächste Woche": that weekday of next week.
    const after = nextWeekAt(at, named + 1);
    if (after > 0) return result(named + 1 + after, addDays(nextMonday(today), weekday - 1));
    return result(named + 1, first === "übernächsten" ? addDays(coming, 7) : coming);
  }

  // "in 3 Tagen", "in einer Woche", "in 2 Wochen".
  if (first === "in" && lead === 0) {
    const count = /^\d{1,3}$/.test(at(1)) ? Number(at(1)) : COUNTS[at(1)];
    const unit = at(2);
    if (count !== undefined && /^tag(e|en)?$/.test(unit)) return result(3, addDays(today, count));
    if (count !== undefined && /^woche(n)?$/.test(unit)) {
      return result(3, addDays(today, 7 * count));
    }
  }

  // "12.12.", "12.12.2027", "1.3.27".
  const dotted = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})?$/.exec(first);
  if (dotted) {
    const year = dotted[3] === undefined ? undefined : Number(dotted[3]);
    return result(1, nextDate(today, Number(dotted[2]), Number(dotted[1]), year));
  }
  // "12. Dezember", "12. Dez. 2027", "12. Dez. 27".
  const numbered = /^(\d{1,2})\.$/.exec(first);
  const month = MONTHS[at(1).replace(/\.$/, "")];
  if (numbered && month !== undefined) {
    // "12. Dezember 15 Uhr": the number is the hour, not the year.
    const year = /^(\d{2}|\d{4})$/.test(at(2)) && at(3) !== "uhr" ? Number(at(2)) : undefined;
    return result(year === undefined ? 2 : 3, nextDate(today, month, Number(numbered[1]), year));
  }
  return null;
}

/** A time starting at token `index`: "um 9", "9 Uhr", "um 14.30 Uhr", "9:30", "9 Uhr 30". */
function matchTime(tokens: readonly Token[], index: number): TimeMatch | null {
  const word = (offset: number) => tokens[index + offset]?.word ?? "";
  const lead = ["um", "bis", "gegen", "ab"].includes(word(0)) ? 1 : 0;
  // A dot at the end of a sentence is the sentence's: "um 9.", "bis 9:30.", "9:30.". Only
  // after "um" is "8.10." surely no date ("bis 23.12." is one).
  const sentenceDot =
    word(0) === "um"
      ? /^(\d{1,2}(?:[:.,]\d{2})?)\.$/
      : lead > 0
        ? /^(\d{1,2}(?::\d{2})?)\.$/
        : /^(\d{1,2}:\d{2})\.$/;
  const value = word(lead).replace(sentenceDot, "$1");
  // "16uhr", "16h" in one word.
  const glued = /^(\d{1,2}(?:[:.]\d{2})?)(?:uhr|h)$/.exec(value);
  if (glued?.[1]) {
    const time = parseTime(glued[1]);
    return time ? { take: lead + 1, time } : null;
  }
  if (!/^\d{1,2}([:.,]\d{2})?$/.test(value)) return null;
  const uhr = word(lead + 1) === "uhr";
  // "ab" says when something begins: a time only with "Uhr".
  if (word(0) === "ab" && !uhr) return null;
  // A number alone or with a dot is a time only with "um" or "Uhr"; "9:30" is one anyway.
  if (lead === 0 && !uhr && !value.includes(":")) return null;
  // "um 10 Prozent": an amount.
  if (!uhr && AMOUNTS.has(word(lead + 1))) return null;
  let time = parseTime(value);
  let take = lead + 1 + (uhr ? 1 : 0);
  // "9 Uhr 30".
  const minutes = uhr && !/[:.,]/.test(value) ? /^([0-5]\d)$/.exec(word(lead + 2)) : null;
  if (time && minutes?.[1]) {
    time = `${time.slice(0, 3)}${minutes[1]}`;
    take += 1;
  }
  return time ? { take, time } : null;
}

const GERMAN: Vocabulary = { dayParts: DAY_PARTS, matchDay, matchTime };
const VOCABULARIES: Readonly<Record<Language, Vocabulary>> = { de: GERMAN, en: ENGLISH };

/**
 * Reads one line of quick entry (B4). The first day and the first time count; a second one
 * stays in the title, unless it names the same day ("Freitag, 4.12."). "#", "@" and "!" need
 * a word that names exactly one project, one person or one priority, else they stay.
 */
export function parseQuickEntry(input: string, context: QuickEntryContext): QuickEntry {
  const text = input.normalize("NFC");
  const tokens = tokenize(text);
  const words = VOCABULARIES[context.language ?? DEFAULT_LANGUAGE];
  const keep = new Set((context.keep ?? []).map((entry) => entry.toLocaleLowerCase("de")));
  const parts: QuickPart[] = [];
  const has = (kind: QuickPart["kind"]) => parts.some((part) => part.kind === kind);
  const span = (from: number, take: number) => {
    const first = tokens[from];
    const last = tokens[from + take - 1];
    if (!first || !last) return null;
    return { text: text.slice(first.start, last.end), start: first.start, end: last.end };
  };
  const kept = (words: string) => keep.has(words.toLocaleLowerCase("de"));
  /** The token where the last day part ends, to join "Freitag, 4.12.". */
  let dayEnd = -1;

  for (let index = 0; index < tokens.length;) {
    const token = tokens[index];
    if (!token) break;
    const sign = token.word[0];
    const name = token.word.slice(1);

    if (sign === "#" && /\p{L}/u.test(name) && !has("project")) {
      if (kept(token.text)) {
        index += 1;
        continue;
      }
      const found = findProject(context.projects ?? [], tokens, index);
      if (found) {
        const where = span(index, found.take);
        if (where && !kept(where.text)) {
          parts.push({ ...where, kind: "project", id: found.project.id, name: found.project.name });
          index += found.take;
          continue;
        }
      }
    }
    if (sign === "@" && name !== "" && !kept(token.text)) {
      const found = findPerson(context.people ?? [], name);
      const where = span(index, 1);
      if (found && where && !parts.some((part) => part.kind === "person" && part.id === found.id)) {
        parts.push({ ...where, kind: "person", id: found.id, name: found.name });
        index += 1;
        continue;
      }
    }
    if (sign === "!" && !has("priority") && !kept(token.text)) {
      const priority = PRIORITIES[name] ?? (token.word === "!!!" ? "HIGH" : undefined);
      const where = span(index, 1);
      if (priority && where) {
        parts.push({ ...where, kind: "priority", priority });
        index += 1;
        continue;
      }
    }
    const day = words.matchDay(tokens, index, context.today);
    if (day) {
      const where = span(index, day.take);
      const previous = parts.find((part) => part.kind === "day");
      if (where && kept(where.text)) {
        // Turned down: all its words stay, none of them is read again.
        index += day.take;
        continue;
      }
      if (where && !previous) {
        parts.push({ ...where, kind: "day", date: day.date });
        index += day.take;
        dayEnd = index;
        const daypartWord = tokens[index]?.word ?? "";
        const daypart = words.dayParts[daypartWord];
        if (daypart && !has("time")) {
          // "heute Abend um 19 Uhr": the time that is typed counts, the part of the day with
          // it; "abends um 7" is 19:00.
          const alone = span(index, 1);
          const found = words.matchTime(tokens, index + 1);
          // A time turned down before stays turned down; "abends um 12" is no evening.
          const explicit =
            found &&
            !kept(span(index + 1, found.take)?.text ?? "") &&
            !(LATER_PARTS.has(daypartWord) && found.time.startsWith("12:"))
              ? found
              : null;
          const take = 1 + (explicit?.take ?? 0);
          const where = span(index, take);
          if (alone && kept(alone.text)) {
            // Turned down: the part of the day stays a word; a time after it is read alone.
            index += 1;
          } else if (where && kept(where.text)) {
            index += take;
          } else if (where) {
            const time = explicit ? afternoon(daypartWord, explicit.time) : daypart;
            parts.push({ ...where, kind: "time", time });
            index += take;
          }
        }
        continue;
      }
      if (where && previous?.kind === "day" && previous.date === day.date && dayEnd === index) {
        // The same day twice in a row: one part.
        parts[parts.indexOf(previous)] = {
          ...previous,
          text: text.slice(previous.start, where.end),
          end: where.end,
        };
        index += day.take;
        dayEnd = index;
        continue;
      }
    }
    const time = words.matchTime(tokens, index);
    if (time) {
      const where = span(index, time.take);
      if (where && kept(where.text)) {
        index += time.take;
        continue;
      }
      if (where && !has("time")) {
        parts.push({ ...where, kind: "time", time: time.time });
        index += time.take;
        continue;
      }
    }
    index += 1;
  }

  const title = titleWithout(text, parts);
  // Without a title that says something, nothing was understood.
  if (parts.length === 0 || !/[\p{L}\p{N}]/u.test(title)) {
    return {
      title: input.trim(),
      due: null,
      projectId: null,
      assigneeIds: [],
      priority: null,
      parts: [],
    };
  }

  const day = parts.find((part) => part.kind === "day");
  const time = parts.find((part) => part.kind === "time");
  const project = parts.find((part) => part.kind === "project");
  const priority = parts.find((part) => part.kind === "priority");
  // A time alone falls on today, or on tomorrow when it is past.
  const date =
    day?.date ??
    (time
      ? context.now !== undefined && time.time <= context.now
        ? addDays(context.today, 1)
        : context.today
      : null);
  return {
    title,
    due: date === null ? null : { date, time: time?.time ?? null },
    projectId: project?.id ?? null,
    assigneeIds: parts.flatMap((part) => (part.kind === "person" ? [part.id] : [])),
    priority: priority?.priority ?? null,
    parts,
  };
}

/**
 * The line without its parts. Punctuation that only belonged to a part goes with it (the
 * comma after "morgen," or brackets around "(bis Freitag)"); spaces are tidied.
 */
function titleWithout(text: string, parts: readonly QuickPart[]): string {
  let title = "";
  let from = 0;
  for (const part of parts) {
    let start = part.start;
    let end = part.end;
    // Brackets or quotes right around the part go with it.
    while (/[([„"“»«']/.test(text[start - 1] ?? "") && /[)\]"“”«»']/.test(text[end] ?? "")) {
      start -= 1;
      end += 1;
    }
    // Punctuation right after it too: "morgen, 9 Uhr", "!hoch!".
    while (/[,;:!?.…]/.test(text[end] ?? "")) end += 1;
    title += text.slice(from, Math.max(from, start));
    from = Math.max(from, end);
  }
  title += text.slice(from);
  return title
    .replace(/\s+/g, " ")
    .replace(/\s+([,;:!?.…)\]])/g, "$1")
    .replace(/([([„])\s+/g, "$1")
    .replace(/^[\s,;:.…]+|[\s,;:]+$/g, "")
    .trim();
}

/**
 * The project the words after "#" name: by its name, compared without case and signs, first
 * exactly, else the one name it begins (with at least two letters). A name with spaces may
 * go on in the next words ("#Website Relaunch").
 */
function findProject<T extends { readonly name: string }>(
  projects: readonly T[],
  tokens: readonly Token[],
  index: number,
): { project: T; take: number } | null {
  const wanted = key(tokens[index]?.word.slice(1) ?? "");
  if (wanted === "") return null;
  const exact = projects.filter((project) => key(project.name) === wanted);
  const begins =
    wanted.length >= 2 ? projects.filter((project) => key(project.name).startsWith(wanted)) : [];
  const project =
    exact.length === 1
      ? exact[0]
      : exact.length === 0 && begins.length === 1
        ? begins[0]
        : undefined;
  if (!project) return null;
  // Take the next words as long as they go on spelling the name.
  let take = 1;
  let spelled = wanted;
  const name = key(project.name);
  while (spelled !== name) {
    const next = key(tokens[index + take]?.word ?? "");
    if (next === "" || !name.startsWith(spelled + next)) break;
    spelled += next;
    take += 1;
  }
  return { project, take };
}

/**
 * The person the word after "@" names: exactly one first name, last name or whole name
 * first, else the one person one of whose names begins with it.
 */
function findPerson<T extends { readonly name: string }>(
  people: readonly T[],
  word: string,
): T | null {
  const wanted = key(word);
  if (wanted === "") return null;
  const names = (person: T) => [key(person.name), ...person.name.split(/[\s-]+/).map(key)];
  const exact = people.filter((person) => names(person).includes(wanted));
  if (exact.length === 1) return exact[0] ?? null;
  if (exact.length > 1) return null;
  const begins = people.filter((person) => names(person).some((name) => name.startsWith(wanted)));
  return begins.length === 1 ? (begins[0] ?? null) : null;
}

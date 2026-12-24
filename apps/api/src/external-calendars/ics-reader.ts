import vm from "node:vm";

import { addDays, dateInZone, isTimeZone, zonedTimeToInstant } from "@hakerl/shared";
import ICAL from "ical.js";

/**
 * Reads the appointments of a few days from an iCalendar file of somebody else (F8,
 * spec 4.26). The file comes from the internet: it is data that may be broken or
 * made to keep the server busy, so everything here has a limit.
 */

/** An appointment with a time, or one that takes whole days (`end` is the day after). */
export interface ReadEvent {
  readonly title: string;
  readonly location: string;
  readonly allDay: boolean;
  /** An instant (ISO), or a calendar date for whole days. */
  readonly start: string;
  readonly end: string;
}

/** The days that are read: from `from` up to and including `to`, as calendar dates. */
export interface DayWindow {
  readonly from: string;
  readonly to: string;
}

/** More than this is not kept, however full the days are. */
export const EVENTS_KEPT = 200;
const TITLE_LENGTH = 300;
/** Longest time the reading may take; a rule that never ends is cut off. */
const BUDGET_MS = 2_000;
/** How many repetitions of one appointment are looked at. */
const REPETITIONS = 20_000;

export class CalendarUnreadable extends Error {}

interface Block {
  uid: string;
  exception: boolean;
  text: string;
}

/** The value of a line like "DTSTART;TZID=Europe/Vienna:20261126T090000". */
function valueOf(block: string, name: string): string | null {
  return new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, "m").exec(block)?.[1]?.trim() ?? null;
}

const digits = (day: string) => day.replaceAll("-", "");

/**
 * Leaves out what cannot touch the window without understanding it: calendars go back for
 * years, and parsing all of it would take seconds. A day more on both sides, as the zones
 * are not known here.
 */
function mayMatter(block: Block, window: DayWindow): boolean {
  const start = valueOf(block.text, "DTSTART")?.slice(0, 8);
  if (!start || !/^\d{8}$/.test(start)) return false;
  if (start > digits(addDays(window.to, 1))) return block.exception;
  const early = digits(addDays(window.from, -1));
  const rule = valueOf(block.text, "RRULE");
  if (rule !== null || valueOf(block.text, "RDATE") !== null) {
    // Repeating by the second, minute or hour is no appointment.
    if (/FREQ=(?:SECOND|MINUTE|HOUR)LY/i.test(rule ?? "")) return false;
    const until = /UNTIL=(\d{8})/i.exec(rule ?? "")?.[1];
    // The last one may take several days.
    return until === undefined || until >= digits(addDays(window.from, -60));
  }
  if (block.exception) return true;
  const end = valueOf(block.text, "DTEND")?.slice(0, 8);
  // Without an end there is a length, or it is one day.
  return (end ?? digits(addDays(isoDay(start), 60))) >= early;
}

const isoDay = (value: string) => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;

export function readCalendar(source: string, window: DayWindow, timeZone: string): ReadEvent[] {
  // Long lines are folded: a line break and a space belong to no value.
  const text = source.replace(/\r?\n[ \t]/g, "");
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new CalendarUnreadable("no calendar");
  const blocks = [...text.matchAll(/^BEGIN:VEVENT\r?$[\s\S]*?^END:VEVENT\r?$/gm)].map(
    ([block]): Block => ({
      uid: valueOf(block, "UID") ?? "",
      exception: valueOf(block, "RECURRENCE-ID") !== null,
      text: block,
    }),
  );
  const zones = [...text.matchAll(/^BEGIN:VTIMEZONE\r?$[\s\S]*?^END:VTIMEZONE\r?$/gm)].map(
    ([zone]) => zone,
  );
  const kept = blocks.filter((block) => mayMatter(block, window));
  const events: ReadEvent[] = [];
  const byUid = new Map<string, Block[]>();
  for (const [index, block] of kept.entries()) {
    const key = block.uid === "" ? `:${String(index)}` : block.uid;
    byUid.set(key, [...(byUid.get(key) ?? []), block]);
  }
  // The clock of vm also stops code from here, wherever it hangs inside the library.
  const run = () => {
    for (const group of byUid.values()) {
      const read = readGroup(group, zones, window, timeZone);
      events.push(...read);
    }
  };
  try {
    vm.runInNewContext("run()", { run }, { timeout: BUDGET_MS });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    // What was read until then is still right.
  }
  return events.sort((a, b) => a.start.localeCompare(b.start)).slice(0, EVENTS_KEPT);
}

/** One appointment with the changes of single repetitions. A broken one is left out. */
function readGroup(
  group: readonly Block[],
  zones: readonly string[],
  window: DayWindow,
  timeZone: string,
): ReadEvent[] {
  try {
    const calendar = new ICAL.Component(
      ICAL.parse(
        ["BEGIN:VCALENDAR", ...zones, ...group.map((block) => block.text), "END:VCALENDAR"].join(
          "\r\n",
        ),
      ) as unknown[],
    );
    const all = calendar.getAllSubcomponents("vevent").map((part) => new ICAL.Event(part));
    const found: ReadEvent[] = [];
    const add = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
      const read = asEvent(event, start, end, window, timeZone);
      if (read) found.push(read);
    };
    const changes = all.filter((event) => event.isRecurrenceException());
    const changed = new Set(
      changes.map((event) =>
        keyOf(event.recurrenceId, zoneNameOf(event, "recurrence-id"), timeZone),
      ),
    );
    for (const event of changes) add(event, event.startDate, event.endDate);
    for (const event of all) {
      if (event.isRecurrenceException()) continue;
      if (!event.isRecurring()) {
        add(event, event.startDate, event.endDate);
        continue;
      }
      const length = event.duration;
      const last = addDays(window.to, 1);
      const expansion = new ICAL.RecurExpansion({
        component: event.component,
        dtstart: event.startDate,
      });
      for (let seen = 0; seen < REPETITIONS && found.length < EVENTS_KEPT; seen += 1) {
        // The types say it is always there; at the end there is none.
        const next = expansion.next() as ICAL.Time | null;
        if (!next || dayOf(next) > last) break;
        if (changed.has(keyOf(next, zoneNameOf(event, "dtstart"), timeZone))) continue;
        const end = next.clone();
        end.addDuration(length);
        add(event, next, end);
      }
    }
    return found;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
    return [];
  }
}

const two = (value: number) => String(value).padStart(2, "0");
const dayOf = (time: ICAL.Time) =>
  `${String(time.year).padStart(4, "0")}-${two(time.month)}-${two(time.day)}`;

/** The zone a property names itself: the library drops one that the file does not describe. */
function zoneNameOf(event: ICAL.Event, property: "dtstart" | "dtend" | "recurrence-id"): string {
  const name: unknown = event.component.getFirstProperty(property)?.getFirstParameter("tzid");
  return typeof name === "string" ? name : "";
}

/**
 * The moment a time of the file means.
 *
 * @param name the zone as its property names it, or ""
 * @param timeZone the zone of the person who looks
 */
function instantOf(time: ICAL.Time, name: string, timeZone: string): Date {
  const zone = time.zone as ICAL.Timezone | null;
  if (zone === ICAL.Timezone.utcTimezone) return time.toJSDate();
  // Named like everywhere: this server knows the rules of the zone itself.
  if (isTimeZone(name)) return wallTime(time, name);
  // "W. Europe Standard Time" and others: the file says itself what they mean.
  if (zone && zone !== ICAL.Timezone.localTimezone) return time.toJSDate();
  // No zone at all: the clocks of the person who looks.
  return wallTime(time, timeZone);
}

const wallTime = (time: ICAL.Time, zone: string) =>
  zonedTimeToInstant(dayOf(time), `${two(time.hour)}:${two(time.minute)}`, zone);

const keyOf = (time: ICAL.Time, name: string, timeZone: string) =>
  time.isDate ? dayOf(time) : instantOf(time, name, timeZone).toISOString();

function asEvent(
  event: ICAL.Event,
  start: ICAL.Time,
  end: ICAL.Time,
  window: DayWindow,
  timeZone: string,
): ReadEvent | null {
  const status = event.component.getFirstPropertyValue("status");
  if (typeof status === "string" && status.toUpperCase() === "CANCELLED") return null;
  const short = (text: unknown) =>
    (typeof text === "string" ? text : "").replace(/\s+/g, " ").trim().slice(0, TITLE_LENGTH);
  const words = { title: short(event.summary), location: short(event.location) };
  if (start.isDate) {
    const from = dayOf(start);
    const to = dayOf(end) > from ? dayOf(end) : addDays(from, 1);
    if (from > window.to || to <= window.from) return null;
    return { ...words, allDay: true, start: from, end: to };
  }
  const zone = zoneNameOf(event, "dtstart");
  const from = instantOf(start, zone, timeZone);
  // The end may be named in a zone of its own; one worked out from the length is not.
  const own = event.isRecurring() ? "" : zoneNameOf(event, "dtend");
  const until = instantOf(end, own || zone, timeZone);
  const to = until < from ? from : until;
  if (dateInZone(from, timeZone) > window.to || dateInZone(to, timeZone) < window.from) return null;
  return { ...words, allDay: false, start: from.toISOString(), end: to.toISOString() };
}

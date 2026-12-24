/**
 * A small writer for iCalendar files (RFC 5545), enough for a feed of events (F4): text is
 * escaped, lines end in CRLF and are folded after 75 octets without splitting a character.
 * Times are written in UTC, so the file needs no VTIMEZONE; whole days are dates.
 */

/** When an event takes place: an instant, or a whole calendar day ("YYYY-MM-DD"). */
export type IcsTime = { readonly at: Date } | { readonly day: string };

export interface IcsEvent {
  /** Stable over time: a calendar replaces the event of the same UID. */
  readonly uid: string;
  /** When the source last changed (DTSTAMP). */
  readonly stamp: Date;
  readonly start: IcsTime;
  /** The end; for whole days the day after the last one (exclusive), as RFC 5545 wants. */
  readonly end: IcsTime;
  readonly summary: string;
  readonly url?: string | undefined;
}

export interface IcsCalendar {
  /** The name a calendar app shows for the subscription. */
  readonly name: string;
  /** PRODID: who made the file. */
  readonly product: string;
  readonly events: readonly IcsEvent[];
}

const CRLF = "\r\n";
const MAX_OCTETS = 75;

/** TEXT as RFC 5545 3.3.11 wants it: backslash, semicolon, comma and line breaks escaped. */
export function escapeText(value: string): string {
  return (
    value
      .replaceAll("\\", "\\\\")
      .replaceAll(";", "\\;")
      .replaceAll(",", "\\,")
      .replaceAll(/\r\n|\r|\n/g, "\\n")
      // Other control characters have no place in a content line (3.1); a tab may stay.
      // eslint-disable-next-line no-control-regex
      .replaceAll(/[\u0000-\u0008\u000a-\u001f\u007f]/g, "")
  );
}

/** A URI value: written as it is, without line breaks or other control characters. */
function uriValue(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replaceAll(/[\u0000-\u001f\u007f]/g, "");
}

/**
 * Folds a content line (3.1): at most 75 octets a line, each further line starts with a space.
 * Never splits a character: the UTF-8 bytes of one code point stay on one line.
 */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  // The first line has 75 octets; the others 74 after their leading space.
  let room = MAX_OCTETS;
  for (const char of line) {
    const size = Buffer.byteLength(char, "utf8");
    if (octets + size > room) {
      parts.push(current);
      current = "";
      octets = 0;
      room = MAX_OCTETS - 1;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

const two = (value: number) => String(value).padStart(2, "0");

/** 20261215T080000Z */
export function utcStamp(instant: Date): string {
  return (
    `${String(instant.getUTCFullYear()).padStart(4, "0")}${two(instant.getUTCMonth() + 1)}` +
    `${two(instant.getUTCDate())}T${two(instant.getUTCHours())}${two(instant.getUTCMinutes())}` +
    `${two(instant.getUTCSeconds())}Z`
  );
}

/** "2026-12-15" → "20261215" */
function dateValue(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Not a calendar day: ${day}`);
  return day.replaceAll("-", "");
}

function timeLine(name: "DTSTART" | "DTEND", time: IcsTime): string {
  return "at" in time
    ? `${name}:${utcStamp(time.at)}`
    : `${name};VALUE=DATE:${dateValue(time.day)}`;
}

/** The whole file, CRLF at the end of every line. */
export function icsCalendar(calendar: IcsCalendar): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${escapeText(calendar.product)}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(calendar.name)}`,
    // How often a calendar app should fetch the feed again; many keep their own rhythm.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const event of calendar.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeText(event.uid)}`,
      `DTSTAMP:${utcStamp(event.stamp)}`,
      timeLine("DTSTART", event.start),
      timeLine("DTEND", event.end),
      `SUMMARY:${escapeText(event.summary)}`,
      ...(event.url ? [`URL:${uriValue(event.url)}`] : []),
      // A task is a reminder in the calendar, not a busy time.
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join(CRLF) + CRLF;
}

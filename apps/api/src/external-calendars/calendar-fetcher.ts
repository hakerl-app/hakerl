import https from "node:https";

import type { CalendarProblem } from "@hakerl/shared";

import { SendFailure } from "../channels/senders.js";
import { checkTarget, guardedLookup } from "../webhooks/webhook-sender.js";

const TIMEOUT_MS = 10_000;
/** Largest calendar file that is read. */
export const CALENDAR_BYTES = 5 * 1024 * 1024;
const REDIRECTS = 3;

export class CalendarFetchError extends Error {
  constructor(readonly problem: CalendarProblem) {
    // Never the address: it is a secret.
    super(`calendar not read: ${problem}`);
  }
}

/**
 * The address as it is asked for: "webcal" is what calendar programs write for https. Only
 * https on port 443 to the internet, as for a webhook (F5); the hosts in the own network an
 * admin allows for webhooks do not count, as everybody may add a calendar.
 */
export function calendarUrl(address: string): URL {
  try {
    return checkTarget(address.replace(/^webcals?:/i, "https:"), []).url;
  } catch (error) {
    if (error instanceof SendFailure) throw new CalendarFetchError("notAllowed");
    throw error;
  }
}

export abstract class CalendarFetcher {
  /** The text behind an address. Throws a CalendarFetchError that names no address. */
  abstract fetch(address: string): Promise<string>;
}

/** The real one: each hop is checked like the first, 10 seconds and 5 MB in all. */
export class HttpCalendarFetcher extends CalendarFetcher {
  async fetch(address: string): Promise<string> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let url = calendarUrl(address);
    for (let hop = 0; hop <= REDIRECTS; hop += 1) {
      const answer = await this.once(url, signal);
      if (typeof answer === "string") return answer;
      url = calendarUrl(answer.href);
    }
    throw new CalendarFetchError("unreachable");
  }

  /** The text, or the address a redirect points to. */
  private once(url: URL, signal: AbortSignal): Promise<string | URL> {
    return new Promise((resolve, reject) => {
      const request = https.request(
        url,
        {
          headers: {
            accept: "text/calendar, text/plain;q=0.5",
            "accept-encoding": "identity",
            "user-agent": "Hakerl-Calendar/1",
          },
          // A new connection each time: a pooled one would skip the check of the address.
          agent: false,
          lookup: guardedLookup,
          signal,
        },
        (answer) => {
          const status = answer.statusCode ?? 0;
          const fail = (problem: CalendarProblem) => {
            answer.destroy();
            reject(new CalendarFetchError(problem));
          };
          if ([301, 302, 303, 307, 308].includes(status)) {
            answer.destroy();
            try {
              resolve(new URL(answer.headers.location ?? "", url));
            } catch {
              reject(new CalendarFetchError("unreachable"));
            }
            return;
          }
          if (status < 200 || status >= 300) {
            fail(status === 408 || status === 429 || status >= 500 ? "unreachable" : "refused");
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          answer.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > CALENDAR_BYTES) fail("tooLarge");
            else chunks.push(chunk);
          });
          answer.on("end", () => {
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
          answer.on("error", () => {
            reject(new CalendarFetchError("unreachable"));
          });
        },
      );
      request.on("error", (error: NodeJS.ErrnoException) => {
        reject(
          new CalendarFetchError(error.code === "WEBHOOK_INTERNAL" ? "notAllowed" : "unreachable"),
        );
      });
      request.end();
    });
  }
}

/**
 * The stand-in (tests, DELIVERY_STUB=1): checks the address like the real one and calls
 * nobody. It gives what a test has set for an address; any other address on example.com
 * gives a small calendar with two appointments of today.
 */
export class StubCalendarFetcher extends CalendarFetcher {
  /** The text for an address, or the problem it gives. */
  readonly answers = new Map<string, string>();
  readonly asked: string[] = [];

  fetch(address: string): Promise<string> {
    let url: URL;
    try {
      url = calendarUrl(address);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    this.asked.push(url.href);
    const set = this.answers.get(url.href);
    if (set !== undefined) {
      return set.startsWith("BEGIN:") || set.startsWith("<")
        ? Promise.resolve(set)
        : Promise.reject(new CalendarFetchError(set as CalendarProblem));
    }
    if (!url.hostname.endsWith("example.com")) {
      return Promise.reject(new CalendarFetchError("unreachable"));
    }
    return Promise.resolve(
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "BEGIN:VEVENT",
        "UID:termin",
        "SUMMARY:Kundentermin",
        "LOCATION:Besprechungsraum",
        "DTSTART:20200101T130000",
        "DTEND:20200101T140000",
        "RRULE:FREQ=DAILY",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:ganztags",
        "SUMMARY:Messewoche",
        "DTSTART;VALUE=DATE:20200101",
        "RRULE:FREQ=DAILY",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    );
  }
}

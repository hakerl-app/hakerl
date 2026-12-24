import { zonedTimeToInstant } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { escapeText, foldLine, icsCalendar, utcStamp } from "./ics.js";
import { type FeedTask, nextDay, taskEvent } from "./task-event.js";

// The calendar feed (F4) as a file: RFC 5545 with CRLF, escaped text and folded lines; the
// events of tasks with a time, with whole days, with a start, and of milestones.

const VIENNA = "Europe/Vienna";
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const task = (extra: Partial<FeedTask>): FeedTask => ({
  id: "018f0000-0000-7000-8000-000000000001",
  title: "Angebot schicken",
  milestone: false,
  dueDate: null,
  dueAt: null,
  startDate: null,
  deadline: null,
  updatedAt: new Date("2026-11-30T09:00:00.000Z"),
  ...extra,
});
const lines = (text: string) => text.split("\r\n");

describe("the iCalendar writer (F4)", () => {
  it("escapes backslash, semicolon, comma and line breaks, and drops control characters", () => {
    expect(escapeText("a\\b;c,d\ne\r\nf\rg")).toBe("a\\\\b\\;c\\,d\\ne\\nf\\ng");
    expect(escapeText("x\u0000y\u0007z\tw\u007f")).toBe("xyz\tw");
    // A colon and quotes need no escaping in a value.
    expect(escapeText('Termin: "Kunde"')).toBe('Termin: "Kunde"');
  });

  it("folds after 75 octets and never splits a character", () => {
    expect(foldLine("x".repeat(75))).toBe("x".repeat(75));
    const long = `SUMMARY:${"ä".repeat(60)}`;
    const folded = foldLine(long).split("\r\n");
    expect(folded.length).toBeGreaterThan(1);
    for (const [index, part] of folded.entries()) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
      if (index > 0) expect(part.startsWith(" ")).toBe(true);
      // Each part is whole UTF-8: decoding it gives no replacement character.
      expect(Buffer.from(part, "utf8").toString("utf8")).not.toContain("�");
    }
    // Unfolding (CRLF and one space removed) gives the line back.
    expect(foldLine(long).replaceAll("\r\n ", "")).toBe(long);
    // Characters outside the BMP (four bytes) and emoji stay whole as well.
    const emoji = `SUMMARY:${"🚀".repeat(30)}`;
    for (const part of foldLine(emoji).split("\r\n")) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
      expect(part.replace(/^ /, "")).toMatch(/^(SUMMARY:)?(🚀)*$/u);
    }
  });

  it("writes a calendar with CRLF line ends and one VEVENT per task", () => {
    const file = icsCalendar({
      name: "Hakerl – Anna, Kern",
      product: "-//Hakerl//Hakerl//DE",
      events: [
        taskEvent(task({ dueDate: day("2026-12-15") }), "https://hakerl.example.com/", "de")!,
      ],
    });
    expect(file.endsWith("\r\n")).toBe(true);
    expect(file.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(lines(file)).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Hakerl//Hakerl//DE",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:Hakerl – Anna\\, Kern",
      "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
      "X-PUBLISHED-TTL:PT1H",
      "BEGIN:VEVENT",
      "UID:018f0000-0000-7000-8000-000000000001@hakerl",
      "DTSTAMP:20261130T090000Z",
      "DTSTART;VALUE=DATE:20261215",
      "DTEND;VALUE=DATE:20261216",
      "SUMMARY:Angebot schicken",
      "URL:https://hakerl.example.com/tasks/018f0000-0000-7000-8000-000000000001",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ]);
  });

  it("puts a task with a time of day at its instant in UTC, summer and winter alike", () => {
    // 9:00 in Vienna is 7:00 UTC in summer time and 8:00 UTC in winter time.
    const summer = taskEvent(
      task({
        dueDate: day("2026-07-01"),
        dueAt: zonedTimeToInstant("2026-07-01", "09:00", VIENNA),
      }),
      null,
      "de",
    )!;
    const winter = taskEvent(
      task({
        dueDate: day("2026-12-01"),
        dueAt: zonedTimeToInstant("2026-12-01", "09:00", VIENNA),
      }),
      null,
      "de",
    )!;
    const text = (event: typeof summer) =>
      lines(icsCalendar({ name: "H", product: "P", events: [event] }));
    expect(text(summer)).toContain("DTSTART:20260701T070000Z");
    expect(text(summer)).toContain("DTEND:20260701T073000Z");
    expect(text(winter)).toContain("DTSTART:20261201T080000Z");
    expect(text(winter)).toContain("DTEND:20261201T083000Z");
    // On the night of the change (25 October 2026) the half hour stays a half hour.
    const change = taskEvent(
      task({
        dueDate: day("2026-10-25"),
        dueAt: zonedTimeToInstant("2026-10-25", "02:45", VIENNA),
      }),
      null,
      "de",
    )!;
    expect("at" in change.end && "at" in change.start).toBe(true);
    if ("at" in change.end && "at" in change.start) {
      expect(change.end.at.getTime() - change.start.at.getTime()).toBe(30 * 60 * 1000);
    }
    // Without a link to the app the event has no URL.
    expect(text(summer).some((line) => line.startsWith("URL:"))).toBe(false);
  });

  it("takes the hard deadline without a due date, and says so (A20)", () => {
    expect(taskEvent(task({ deadline: day("2026-12-31") }), null, "de")).toMatchObject({
      summary: "Angebot schicken (harter Termin)",
      start: { day: "2026-12-31" },
      end: { day: "2027-01-01" },
    });
    // With a due date that day counts, and the title stays as it is.
    expect(
      taskEvent(task({ dueDate: day("2026-12-20"), deadline: day("2026-12-31") }), null, "de"),
    ).toMatchObject({ summary: "Angebot schicken", start: { day: "2026-12-20" } });
  });

  it("spans whole days from the start to the due day, and marks a milestone", () => {
    const spanned = taskEvent(
      task({
        dueDate: day("2026-12-31"),
        dueAt: new Date("2026-12-31T14:00:00.000Z"),
        startDate: day("2026-12-28"),
      }),
      null,
      "de",
    );
    expect(spanned).toMatchObject({ start: { day: "2026-12-28" }, end: { day: "2027-01-01" } });
    const milestone = taskEvent(
      task({ title: "Go-live", milestone: true, dueDate: day("2027-02-01") }),
      null,
      "de",
    );
    expect(milestone).toMatchObject({
      summary: "◆ Go-live",
      start: { day: "2027-02-01" },
      end: { day: "2027-02-02" },
    });
    expect(taskEvent(task({}), null, "de")).toBe(null);
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
    expect(nextDay("2027-02-28")).toBe("2027-03-01");
  });

  it("keeps special characters of a title as text, without breaking the file", () => {
    const file = icsCalendar({
      name: "H",
      product: "P",
      events: [
        taskEvent(
          task({
            title: "Rückruf; Müller, GmbH\nBEGIN:VEVENT\\ 🚀 " + "lang ".repeat(30),
            dueDate: day("2026-12-15"),
          }),
          null,
          "de",
        )!,
      ],
    });
    const unfolded = file.replaceAll("\r\n ", "");
    expect(lines(unfolded).filter((line) => line === "BEGIN:VEVENT")).toHaveLength(1);
    expect(unfolded).toContain("SUMMARY:Rückruf\\; Müller\\, GmbH\\nBEGIN:VEVENT\\\\ 🚀 lang lang");
    for (const line of lines(file)) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
  });

  it("writes instants with four-digit years and zero padding", () => {
    expect(utcStamp(new Date("2026-01-02T03:04:05.678Z"))).toBe("20260102T030405Z");
  });
});

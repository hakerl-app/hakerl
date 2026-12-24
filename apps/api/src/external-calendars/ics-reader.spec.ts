import { describe, expect, it } from "vitest";

import { CalendarUnreadable, EVENTS_KEPT, readCalendar } from "./ics-reader.js";

// F8: reading calendars of other programs. "Today" is Thursday 26 November 2026.

const VIENNA = "Europe/Vienna";
const TODAY = { from: "2026-11-26", to: "2026-11-26" };

const calendar = (...parts: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...parts, "END:VCALENDAR", ""].join("\r\n");
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const read = (text: string, window = TODAY, zone = VIENNA) => readCalendar(text, window, zone);
const brief = (text: string, window = TODAY, zone = VIENNA) =>
  read(text, window, zone).map((entry) => `${entry.title} ${entry.start} ${entry.end}`);

const OUTLOOK_ZONE = `BEGIN:VTIMEZONE
TZID:W. Europe Standard Time
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE`.replaceAll("\n", "\r\n");

describe("reading a foreign calendar (F8)", () => {
  it("reads title, place and time, in every way a zone is written", () => {
    const text = calendar(
      OUTLOOK_ZONE,
      event(
        "UID:1",
        "SUMMARY:Jour fixe\\, Team",
        "LOCATION:Raum 2\\nErdgeschoss",
        "DTSTART:20261126T080000Z",
        "DTEND:20261126T090000Z",
      ),
      // Known by name, not described in the file.
      event(
        "UID:2",
        "SUMMARY:Name",
        "DTSTART;TZID=America/New_York:20261126T050000",
        "DURATION:PT30M",
      ),
      // Known only through the file.
      event(
        "UID:3",
        "SUMMARY:Outlook",
        "DTSTART;TZID=W. Europe Standard Time:20261126T120000",
        "DTEND;TZID=W. Europe Standard Time:20261126T123000",
      ),
      // No zone: the clocks of the person.
      event("UID:4", "SUMMARY:Ohne", "DTSTART:20261126T140000", "DTEND:20261126T150000"),
    );
    expect(read(text)[0]).toEqual({
      title: "Jour fixe, Team",
      location: "Raum 2 Erdgeschoss",
      allDay: false,
      start: "2026-11-26T08:00:00.000Z",
      end: "2026-11-26T09:00:00.000Z",
    });
    expect(brief(text).slice(1)).toEqual([
      "Name 2026-11-26T10:00:00.000Z 2026-11-26T10:30:00.000Z",
      "Outlook 2026-11-26T11:00:00.000Z 2026-11-26T11:30:00.000Z",
      "Ohne 2026-11-26T13:00:00.000Z 2026-11-26T14:00:00.000Z",
    ]);
  });

  it("knows whole days, several days and what is not today", () => {
    const text = calendar(
      event(
        "UID:1",
        "SUMMARY:Feiertag",
        "DTSTART;VALUE=DATE:20261126",
        "DTEND;VALUE=DATE:20261127",
      ),
      event("UID:2", "SUMMARY:Messe", "DTSTART;VALUE=DATE:20261124", "DTEND;VALUE=DATE:20261128"),
      event("UID:3", "SUMMARY:Vorbei", "DTSTART;VALUE=DATE:20261125", "DTEND;VALUE=DATE:20261126"),
      event("UID:4", "SUMMARY:Ein Tag ohne Ende", "DTSTART;VALUE=DATE:20261126"),
      event("UID:5", "SUMMARY:Morgen", "DTSTART:20261126T230000Z", "DTEND:20261126T233000Z"),
      event("UID:6", "SUMMARY:Nacht", "DTSTART:20261125T220000Z", "DTEND:20261126T010000Z"),
    );
    expect(brief(text)).toEqual([
      "Messe 2026-11-24 2026-11-28",
      "Nacht 2026-11-25T22:00:00.000Z 2026-11-26T01:00:00.000Z",
      "Feiertag 2026-11-26 2026-11-27",
      "Ein Tag ohne Ende 2026-11-26 2026-11-27",
    ]);
  });

  it("repeats, leaves out and moves single appointments", () => {
    const series = [
      "UID:s",
      "SUMMARY:Stand-up",
      // Since the summer: at nine by the clock, whatever the time of the year.
      "DTSTART;TZID=Europe/Vienna:20260601T090000",
      "DTEND;TZID=Europe/Vienna:20260601T091500",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TH",
    ];
    expect(brief(calendar(event(...series)))).toEqual([
      "Stand-up 2026-11-26T08:00:00.000Z 2026-11-26T08:15:00.000Z",
    ]);
    expect(brief(calendar(event(...series, "EXDATE;TZID=Europe/Vienna:20261126T090000")))).toEqual(
      [],
    );
    const moved = (from: string, to: string, ...more: string[]) =>
      event(
        "UID:s",
        "SUMMARY:Verschoben",
        `RECURRENCE-ID;TZID=Europe/Vienna:${from}`,
        `DTSTART;TZID=Europe/Vienna:${to}`,
        ...more,
      );
    // Moved within the day, onto the day, away from it, and called off.
    expect(
      brief(
        calendar(event(...series), moved("20261126T090000", "20261126T110000", "DURATION:PT1H")),
      ),
    ).toEqual(["Verschoben 2026-11-26T10:00:00.000Z 2026-11-26T11:00:00.000Z"]);
    expect(
      brief(
        calendar(event(...series), moved("20261130T090000", "20261126T160000", "DURATION:PT1H")),
      ),
    ).toHaveLength(2);
    expect(
      brief(
        calendar(event(...series), moved("20261126T090000", "20261127T090000", "DURATION:PT1H")),
      ),
    ).toEqual([]);
    expect(
      brief(
        calendar(event(...series), moved("20261126T090000", "20261126T090000", "STATUS:CANCELLED")),
      ),
    ).toEqual([]);
    expect(
      brief(
        calendar(
          event(
            "UID:e",
            "SUMMARY:Aus",
            "DTSTART:20200101T080000Z",
            "DTEND:20200101T090000Z",
            "RRULE:FREQ=DAILY;UNTIL=20200201T000000Z",
          ),
        ),
      ),
    ).toEqual([]);
    expect(
      brief(
        calendar(
          event(
            "UID:c",
            "SUMMARY:Dreimal",
            "DTSTART:20261125T080000Z",
            "DTEND:20261125T090000Z",
            "RRULE:FREQ=DAILY;COUNT=3",
          ),
        ),
      ),
    ).toHaveLength(1);
  });

  it("takes lines that are folded, and leaves out what is broken", () => {
    const text = calendar(
      event(
        "UID:1",
        "SUMMARY:Ein langer",
        "  Titel",
        "DTSTART:20261126T080000Z",
        "DTEND:20261126T0",
        " 90000Z",
      ),
      event("UID:2", "SUMMARY:Kaputt", "DTSTART:20261126Tabc", "RRULE:FREQ=OFT"),
      event("UID:3", "SUMMARY:Ohne Zeit"),
      event("UID:4", "SUMMARY:Rückwärts", "DTSTART:20261126T080000Z", "DTEND:20261126T070000Z"),
    );
    expect(brief(text)).toContain(
      "Ein langer Titel 2026-11-26T08:00:00.000Z 2026-11-26T09:00:00.000Z",
    );
    expect(brief(text)).toContain("Rückwärts 2026-11-26T08:00:00.000Z 2026-11-26T08:00:00.000Z");
    expect(brief(text).some((line) => line.startsWith("Ohne Zeit"))).toBe(false);
    expect(() => read("<html>Bitte anmelden</html>")).toThrow(CalendarUnreadable);
    expect(read(calendar())).toEqual([]);
  });

  it("does not let a file keep the server busy", () => {
    const started = Date.now();
    const rules = [
      "FREQ=SECONDLY",
      "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=31",
      "FREQ=MONTHLY;BYMONTHDAY=31;BYMONTH=2",
      "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30",
      "FREQ=YEARLY;BYYEARDAY=366;INTERVAL=3;BYDAY=MO;BYHOUR=0,1,2,3;BYMINUTE=0,1,2;BYSECOND=0,1",
      "FREQ=DAILY;INTERVAL=0",
      "FREQ=WEEKLY;BYSETPOS=400",
    ];
    const text = calendar(
      ...rules.map((rule, index) =>
        event(
          `UID:${String(index)}`,
          "SUMMARY:Endlos",
          "DTSTART:19700101T080000Z",
          "DURATION:PT1H",
          `RRULE:${rule}`,
        ),
      ),
      ...Array.from({ length: 300 }, (_, index) =>
        event(
          `UID:x${String(index)}`,
          `SUMMARY:Voll ${String(index)}`,
          "DTSTART:20261126T080000Z",
          "DURATION:PT1H",
        ),
      ),
    );
    expect(read(text).length).toBeLessThanOrEqual(EVENTS_KEPT);
    expect(Date.now() - started).toBeLessThan(6_000);
  });

  it("is quick with a calendar of many years", () => {
    const text = calendar(
      ...Array.from({ length: 12_000 }, (_, index) =>
        event(
          `UID:${String(index)}`,
          "SUMMARY:Alt",
          `DTSTART:2015${String((index % 12) + 1).padStart(2, "0")}11T080000Z`,
          "DTEND:20150111T090000Z",
          `DESCRIPTION:${"x".repeat(200)}`,
        ),
      ),
      event("UID:heute", "SUMMARY:Heute", "DTSTART:20261126T080000Z", "DTEND:20261126T090000Z"),
    );
    const started = Date.now();
    expect(brief(text)).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

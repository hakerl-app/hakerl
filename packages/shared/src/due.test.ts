import { describe, expect, it } from "vitest";

import {
  dateInZone,
  deadlineState,
  dueInputSchema,
  dueState,
  isCalendarDate,
  planDay,
  type PlanFields,
  planState,
  planToday,
  timeInZone,
  zonedTimeToInstant,
} from "./due.js";

const VIENNA = "Europe/Vienna";
const iso = (date: string, time: string, zone = VIENNA) =>
  zonedTimeToInstant(date, time, zone).toISOString();

describe("calendar dates and times", () => {
  it("accepts real days only", () => {
    expect(isCalendarDate("2026-11-27")).toBe(true);
    expect(isCalendarDate("2028-02-29")).toBe(true);
    expect(isCalendarDate("2026-02-29")).toBe(false);
    expect(isCalendarDate("2026-02-30")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
    expect(isCalendarDate("27.11.2026")).toBe(false);
  });

  it("validates the due date sent by the interface", () => {
    expect(dueInputSchema.parse({ date: "2026-11-27" })).toEqual({
      date: "2026-11-27",
      time: null,
    });
    expect(dueInputSchema.parse({ date: "2026-11-27", time: "09:05" })).toEqual({
      date: "2026-11-27",
      time: "09:05",
    });
    for (const bad of [
      { date: "2026-02-30" },
      { date: "2026-11-27", time: "24:00" },
      { date: "2026-11-27", time: "9:5" },
      { time: "10:00" },
      { date: "2026-11-27", zone: "x" },
    ]) {
      expect(dueInputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("reads date and time in a time zone", () => {
    const instant = new Date("2026-11-27T23:30:00.000Z");
    expect(dateInZone(instant, VIENNA)).toBe("2026-11-28");
    expect(timeInZone(instant, VIENNA)).toBe("00:30");
    expect(dateInZone(instant, "UTC")).toBe("2026-11-27");
    expect(dateInZone(instant, "America/New_York")).toBe("2026-11-27");
    expect(timeInZone(new Date("2026-07-01T10:00:00.000Z"), VIENNA)).toBe("12:00");
  });
});

describe("zonedTimeToInstant (Europe/Vienna unless stated)", () => {
  it("uses winter time (UTC+1) and summer time (UTC+2)", () => {
    expect(iso("2026-11-27", "10:00")).toBe("2026-11-27T09:00:00.000Z");
    expect(iso("2026-07-01", "10:00")).toBe("2026-07-01T08:00:00.000Z");
    expect(iso("2026-11-27", "00:00")).toBe("2026-11-26T23:00:00.000Z");
  });

  it("handles the days of the clock change away from the change itself", () => {
    // 29 March 2026: clocks go from 02:00 to 03:00. 25 October 2026: from 03:00 back to 02:00.
    expect(iso("2026-03-29", "01:30")).toBe("2026-03-29T00:30:00.000Z");
    expect(iso("2026-03-29", "03:30")).toBe("2026-03-29T01:30:00.000Z");
    expect(iso("2026-10-25", "01:30")).toBe("2026-10-24T23:30:00.000Z");
    expect(iso("2026-10-25", "03:30")).toBe("2026-10-25T02:30:00.000Z");
  });

  it("moves a skipped time forward (02:30 does not exist on 29 March)", () => {
    expect(iso("2026-03-29", "02:30")).toBe("2026-03-29T01:30:00.000Z");
    expect(timeInZone(zonedTimeToInstant("2026-03-29", "02:30", VIENNA), VIENNA)).toBe("03:30");
  });

  it("takes the first occurrence of a repeated time (02:30 happens twice on 25 October)", () => {
    expect(iso("2026-10-25", "02:30")).toBe("2026-10-25T00:30:00.000Z");
  });

  it("works for other zones, also across the date line and with half-hour offsets", () => {
    expect(iso("2026-11-27", "10:00", "UTC")).toBe("2026-11-27T10:00:00.000Z");
    expect(iso("2026-11-27", "10:00", "America/New_York")).toBe("2026-11-27T15:00:00.000Z");
    expect(iso("2026-11-27", "10:00", "Asia/Kolkata")).toBe("2026-11-27T04:30:00.000Z");
    expect(iso("2026-11-27", "10:00", "Pacific/Auckland")).toBe("2026-11-26T21:00:00.000Z");
  });

  it("round-trips: the instant shows the wanted time in its zone", () => {
    for (const zone of [VIENNA, "America/Los_Angeles", "Asia/Tokyo", "Australia/Adelaide"]) {
      for (const [date, time] of [
        ["2026-01-15", "08:15"],
        ["2026-06-30", "23:59"],
        ["2026-12-31", "00:00"],
      ] as const) {
        const instant = zonedTimeToInstant(date, time, zone);
        expect(`${dateInZone(instant, zone)} ${timeInZone(instant, zone)}`).toBe(`${date} ${time}`);
      }
    }
  });

  it("rejects malformed input", () => {
    expect(() => zonedTimeToInstant("2026-02-30", "10:00", VIENNA)).toThrow(RangeError);
    expect(() => zonedTimeToInstant("2026-11-27", "25:00", VIENNA)).toThrow(RangeError);
  });
});

describe("dueState (SPEC 4.2)", () => {
  const open = (dueDate: string | null, dueAt: string | null = null) => ({
    dueDate,
    dueAt,
    done: false,
  });
  const at = (value: string) => new Date(value);

  it("has no state without a due date", () => {
    expect(dueState(open(null), at("2026-11-27T12:00:00Z"), VIENNA)).toBe("none");
  });

  it("without a time: due today all day, overdue from the day after", () => {
    const task = open("2026-11-27");
    expect(dueState(task, at("2026-11-26T22:59:00Z"), VIENNA)).toBe("upcoming"); // 26th, 23:59
    expect(dueState(task, at("2026-11-26T23:00:00Z"), VIENNA)).toBe("today"); // 27th, 00:00
    expect(dueState(task, at("2026-11-27T22:59:00Z"), VIENNA)).toBe("today"); // 27th, 23:59
    expect(dueState(task, at("2026-11-27T23:00:00Z"), VIENNA)).toBe("overdue"); // 28th, 00:00
  });

  it("with a time: overdue from that time on", () => {
    const task = open("2026-11-27", "2026-11-27T09:00:00.000Z"); // 10:00 in Vienna
    expect(dueState(task, at("2026-11-26T12:00:00Z"), VIENNA)).toBe("upcoming");
    expect(dueState(task, at("2026-11-27T08:59:59Z"), VIENNA)).toBe("today");
    expect(dueState(task, at("2026-11-27T09:00:00Z"), VIENNA)).toBe("today");
    expect(dueState(task, at("2026-11-27T09:00:01Z"), VIENNA)).toBe("overdue");
  });

  it("depends on the user's time zone", () => {
    const task = open("2026-11-27");
    const moment = at("2026-11-27T23:30:00Z"); // Vienna: already the 28th. New York: still the 27th.
    expect(dueState(task, moment, VIENNA)).toBe("overdue");
    expect(dueState(task, moment, "America/New_York")).toBe("today");

    // A time set in Vienna (27th, 00:30) falls on the 26th for a user in New York.
    const early = open("2026-11-27", "2026-11-26T23:30:00.000Z");
    expect(dueState(early, at("2026-11-26T20:00:00Z"), "America/New_York")).toBe("today");
    expect(dueState(early, at("2026-11-26T20:00:00Z"), VIENNA)).toBe("upcoming");
  });

  it("a done task is never overdue", () => {
    expect(
      dueState(
        { dueDate: "2020-01-01", dueAt: null, done: true },
        at("2026-11-27T12:00:00Z"),
        VIENNA,
      ),
    ).toBe("done");
  });
});

describe("the hard deadline (A20)", () => {
  const zone = "Europe/Vienna";
  const now = new Date("2030-01-15T10:00:00.000Z");
  const task = (fields: Partial<PlanFields>): PlanFields => ({
    dueDate: null,
    dueAt: null,
    done: false,
    ...fields,
  });

  it.each([
    [null, false, "none"],
    ["2030-01-14", false, "missed"],
    ["2030-01-14", true, "done"],
    ["2030-01-15", false, "today"],
    ["2030-01-16", false, "tomorrow"],
    ["2030-01-17", false, "upcoming"],
  ] as const)("%s, done %s: %s", (deadline, done, state) => {
    expect(deadlineState({ deadline, done }, "2030-01-15")).toBe(state);
  });

  it("takes the place of a missing due date, and only then", () => {
    expect(planDay(task({ deadline: "2030-01-20" }), zone)).toBe("2030-01-20");
    expect(planDay(task({ deadline: "2030-01-20", dueDate: "2030-01-18" }), zone)).toBe(
      "2030-01-18",
    );
    expect(planDay(task({}), zone)).toBeNull();
  });

  it("makes a task overdue once missed, and a task of today on its day", () => {
    expect(planState(task({ dueDate: "2030-01-18", deadline: "2030-01-14" }), now, zone)).toBe(
      "overdue",
    );
    expect(planState(task({ deadline: "2030-01-16" }), now, zone)).toBe("upcoming");
    expect(planState(task({ deadline: "2030-01-14", done: true }), now, zone)).toBe("done");
    expect(planToday(task({ dueDate: "2030-01-18", deadline: "2030-01-15" }), now, zone)).toBe(
      true,
    );
    expect(planToday(task({ dueDate: "2030-01-18" }), now, zone)).toBe(false);
  });
});

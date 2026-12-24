import { describe, expect, it } from "vitest";

import { addDays } from "./calendar.js";
import {
  createReminderRequestSchema,
  relativeReminderInstant,
  REMINDER_MAX_OFFSET_MINUTES,
} from "./reminders.js";

const VIENNA = "Europe/Vienna";
const iso = (date: Date | null) => date?.toISOString() ?? null;
const HOUR = 60;
const DAY = 24 * HOUR;

describe("relativeReminderInstant (A4, SPEC 4.2)", () => {
  it("has nothing to count from while the task has no due date", () => {
    expect(relativeReminderInstant({ dueDate: null, dueAt: null }, HOUR, VIENNA)).toBeNull();
  });

  it("counts back from the due time", () => {
    // Due 1 December 2026, 14:00 in Vienna (13:00 UTC).
    const due = { dueDate: "2026-12-01", dueAt: "2026-12-01T13:00:00.000Z" };
    expect(iso(relativeReminderInstant(due, 0, VIENNA))).toBe("2026-12-01T13:00:00.000Z");
    expect(iso(relativeReminderInstant(due, 10, VIENNA))).toBe("2026-12-01T12:50:00.000Z");
    expect(iso(relativeReminderInstant(due, HOUR, VIENNA))).toBe("2026-12-01T12:00:00.000Z");
    expect(iso(relativeReminderInstant(due, DAY, VIENNA))).toBe("2026-11-30T13:00:00.000Z");
    expect(iso(relativeReminderInstant(due, 7 * DAY, VIENNA))).toBe("2026-11-24T13:00:00.000Z");
  });

  it("counts from 09:00 of the owner when the due date has no time", () => {
    const due = { dueDate: "2026-12-01", dueAt: null };
    // 09:00 in Vienna is 08:00 UTC in winter.
    expect(iso(relativeReminderInstant(due, 0, VIENNA))).toBe("2026-12-01T08:00:00.000Z");
    expect(iso(relativeReminderInstant(due, HOUR, VIENNA))).toBe("2026-12-01T07:00:00.000Z");
    expect(iso(relativeReminderInstant(due, DAY, VIENNA))).toBe("2026-11-30T08:00:00.000Z");
    // The same task for somebody in New York: 09:00 there is 14:00 UTC.
    expect(iso(relativeReminderInstant(due, 0, "America/New_York"))).toBe(
      "2026-12-01T14:00:00.000Z",
    );
  });

  it("keeps the time of day across the change to summer time", () => {
    // Clocks go forward in Vienna on 29 March 2026 at 02:00.
    const due = { dueDate: "2026-03-30", dueAt: "2026-03-30T08:00:00.000Z" }; // 10:00 CEST
    // One day before is 29 March 10:00 CEST, two days before is 28 March 10:00 CET.
    expect(iso(relativeReminderInstant(due, DAY, VIENNA))).toBe("2026-03-29T08:00:00.000Z");
    expect(iso(relativeReminderInstant(due, 2 * DAY, VIENNA))).toBe("2026-03-28T09:00:00.000Z");
    // A lead in hours is plain time: 12 hours before 29 March 10:00 CEST is 28 March 21:00 CET.
    const sunday = { dueDate: "2026-03-29", dueAt: "2026-03-29T08:00:00.000Z" };
    expect(iso(relativeReminderInstant(sunday, 12 * HOUR, VIENNA))).toBe(
      "2026-03-28T20:00:00.000Z",
    );
  });

  it("keeps the time of day across the change to winter time", () => {
    // Clocks go back in Vienna on 25 October 2026 at 03:00.
    const due = { dueDate: "2026-10-26", dueAt: null }; // 09:00 CET = 08:00 UTC
    expect(iso(relativeReminderInstant(due, 0, VIENNA))).toBe("2026-10-26T08:00:00.000Z");
    // Two days before: 24 October 09:00 CEST = 07:00 UTC.
    expect(iso(relativeReminderInstant(due, 2 * DAY, VIENNA))).toBe("2026-10-24T07:00:00.000Z");
  });

  it("splits a lead into whole days on the calendar and the rest in minutes", () => {
    const due = { dueDate: "2026-03-30", dueAt: "2026-03-30T08:00:00.000Z" }; // 10:00 CEST
    // 1 day and 2 hours before: 29 March 08:00 CEST.
    expect(iso(relativeReminderInstant(due, DAY + 2 * HOUR, VIENNA))).toBe(
      "2026-03-29T06:00:00.000Z",
    );
  });
});

describe("addDays", () => {
  it("crosses months, years and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-11-26", 0)).toBe("2026-11-26");
    expect(addDays("2026-11-26", 30)).toBe("2026-12-26");
  });
});

describe("createReminderRequestSchema (A4)", () => {
  it("accepts a point in time or a lead before the due date", () => {
    const absolute = { kind: "ABSOLUTE", at: { date: "2026-12-01", time: "09:30" } };
    expect(createReminderRequestSchema.parse(absolute)).toEqual(absolute);
    expect(createReminderRequestSchema.parse({ kind: "RELATIVE", offsetMinutes: 0 })).toEqual({
      kind: "RELATIVE",
      offsetMinutes: 0,
    });
  });

  it.each([
    { kind: "ABSOLUTE", at: { date: "2026-02-30", time: "09:30" } },
    { kind: "ABSOLUTE", at: { date: "2026-12-01", time: "24:00" } },
    { kind: "ABSOLUTE", at: { date: "2026-12-01" } },
    { kind: "ABSOLUTE", offsetMinutes: 5 },
    { kind: "RELATIVE", offsetMinutes: -1 },
    { kind: "RELATIVE", offsetMinutes: 1.5 },
    { kind: "RELATIVE", offsetMinutes: REMINDER_MAX_OFFSET_MINUTES + 1 },
    { kind: "RELATIVE", offsetMinutes: 5, at: { date: "2026-12-01", time: "09:30" } },
    { kind: "OTHER" },
    {},
  ])("refuses %j", (body) => {
    expect(createReminderRequestSchema.safeParse(body).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { afterHoursDueDate } from "./after-hours.js";

// B13: after hours a new task is meant for the next workday that has not begun yet.

const VIENNA = "Europe/Vienna";
/** A wall clock time in Vienna in November (UTC+1). */
const vienna = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`);

describe("the after-hours hint (B13)", () => {
  it("gives Monday from Friday 19:00 on", () => {
    // 27.11.2026 is a Friday.
    expect(afterHoursDueDate(vienna("2026-11-27", "19:00"), VIENNA)).toBe("2026-11-30");
    expect(afterHoursDueDate(vienna("2026-11-27", "23:59"), VIENNA)).toBe("2026-11-30");
  });

  it("gives Monday on Saturday and Sunday, all day", () => {
    expect(afterHoursDueDate(vienna("2026-11-28", "12:00"), VIENNA)).toBe("2026-11-30");
    expect(afterHoursDueDate(vienna("2026-11-29", "00:30"), VIENNA)).toBe("2026-11-30");
    expect(afterHoursDueDate(vienna("2026-11-29", "23:59"), VIENNA)).toBe("2026-11-30");
  });

  it("gives nothing during working hours", () => {
    // 1.12.2026 is a Tuesday.
    expect(afterHoursDueDate(vienna("2026-12-01", "18:59"), VIENNA)).toBeNull();
    expect(afterHoursDueDate(vienna("2026-12-01", "06:00"), VIENNA)).toBeNull();
  });

  it("gives the same day early in the morning, the next one in the evening", () => {
    expect(afterHoursDueDate(vienna("2026-12-01", "05:59"), VIENNA)).toBe("2026-12-01");
    expect(afterHoursDueDate(vienna("2026-12-01", "19:00"), VIENNA)).toBe("2026-12-02");
    // Monday early: Monday itself.
    expect(afterHoursDueDate(vienna("2026-11-30", "03:00"), VIENNA)).toBe("2026-11-30");
  });

  it("counts in the user's time zone", () => {
    // 18:30 in Vienna is 12:30 in New York and 02:30 the next day in Tokyo.
    const instant = vienna("2026-12-01", "18:30");
    expect(afterHoursDueDate(instant, VIENNA)).toBeNull();
    expect(afterHoursDueDate(instant, "America/New_York")).toBeNull();
    expect(afterHoursDueDate(instant, "Asia/Tokyo")).toBe("2026-12-02");
    // 19:30 in Vienna on a Friday is still working time in New York.
    const friday = vienna("2026-11-27", "19:30");
    expect(afterHoursDueDate(friday, VIENNA)).toBe("2026-11-30");
    expect(afterHoursDueDate(friday, "America/New_York")).toBeNull();
  });
});

// @vitest-environment node
import i18next from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

import de from "@/i18n/locales/de.json";
import en from "@/i18n/locales/en.json";

import { describeDay, parseTime } from "./day-text";

const i18n = i18next.createInstance();
beforeAll(async () => {
  await i18n.init({
    lng: "de",
    resources: { de: { translation: de }, en: { translation: en } },
  });
});

describe("how a day reads (V10)", () => {
  const today = "2026-11-28";
  const read = (day: string, time = "") => describeDay(day, time, today, "de", i18n.t);

  it("says Heute and Morgen in words", () => {
    expect(read("2026-11-28")).toBe("Heute");
    expect(read("2026-11-29")).toBe("Morgen");
  });

  it("shows weekday, day and month for every other day", () => {
    expect(read("2026-11-30")).toBe("Mo., 30. Nov.");
    expect(read("2026-11-27")).toBe("Fr., 27. Nov.");
    expect(read("2026-12-06")).toBe("So., 6. Dez.");
  });

  it("adds the year when it is not this year", () => {
    expect(read("2027-01-20")).toBe("Mi., 20. Jan. 2027");
    expect(read("2025-12-31")).toBe("Mi., 31. Dez. 2025");
  });

  it("puts a time after the day", () => {
    expect(read("2026-11-28", "14:00")).toBe("Heute, 14:00");
    expect(read("2026-12-06", "09:30")).toBe("So., 6. Dez., 09:30");
  });

  it("follows the language of the app, not the one of the machine", () => {
    const t = i18n.getFixedT("en");
    expect(describeDay("2026-11-28", "", today, "en", t)).toBe("Today");
    expect(describeDay("2026-12-06", "", today, "en", t)).toBe("Sun, Dec 6");
  });
});

describe("a time as people type it (V10)", () => {
  it.each([
    ["14", "14:00"],
    ["9", "09:00"],
    ["9:30", "09:30"],
    ["09:05", "09:05"],
    ["14.30", "14:30"],
    ["14,30", "14:30"],
    ["1430", "14:30"],
    ["930", "09:30"],
    ["14h15", "14:15"],
    ["9 Uhr", "09:00"],
    [" 23:59 ", "23:59"],
    ["0", "00:00"],
  ])("reads %s as %s", (text, time) => {
    expect(parseTime(text)).toBe(time);
  });

  it.each(["", "24", "12:60", "abc", "12:", "1:2:3", "-1", "12345"])("refuses %j", (text) => {
    expect(parseTime(text)).toBeNull();
  });
});

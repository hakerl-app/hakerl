import { describe, expect, it } from "vitest";

import { ESTIMATE_MAX_MINUTES, parseDuration, splitDuration } from "./time.js";

describe("reading a duration (A16)", () => {
  it.each([
    ["2", 120],
    ["1,5", 90],
    ["0.25", 15],
    ["90 min", 90],
    ["1:30", 90],
    ["0:45", 45],
    ["1,5 h", 90],
    ["1.5h", 90],
    ["2 Std.", 120],
    ["2 Stunden", 120],
    ["1 h 30 min", 90],
    ["1h30m", 90],
    ["1 Std. 30 Min.", 90],
    ["45m", 45],
    ["45 Minuten", 45],
    [" 3 H ", 180],
    ["0,25 h", 15],
  ])("reads „%s“ as %i minutes", (text, minutes) => {
    expect(parseDuration(text)).toBe(minutes);
  });

  it.each(["", "  ", "0", "abc", "1:75", "h", "-5", "1 h 2 h", "1:30:00"])(
    "reads nothing from „%s“",
    (text) => {
      expect(parseDuration(text)).toBeNull();
    },
  );

  it("stops at 999 hours", () => {
    expect(parseDuration("999 h")).toBe(ESTIMATE_MAX_MINUTES);
    expect(parseDuration("999")).toBe(ESTIMATE_MAX_MINUTES);
    expect(parseDuration("1000 h")).toBeNull();
  });

  it("splits minutes into hours and minutes", () => {
    expect(splitDuration(90)).toEqual({ hours: 1, minutes: 30 });
    expect(splitDuration(45)).toEqual({ hours: 0, minutes: 45 });
    expect(splitDuration(120)).toEqual({ hours: 2, minutes: 0 });
  });
});

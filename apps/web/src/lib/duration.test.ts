import { describe, expect, it } from "vitest";

import i18n from "@/i18n";

import { formatDuration } from "./duration";

describe("a duration in words (A16)", () => {
  it("says hours and minutes in German", () => {
    const t = i18n.getFixedT("de");
    expect(formatDuration(45, t)).toBe("45 Min.");
    expect(formatDuration(120, t)).toBe("2 Std.");
    expect(formatDuration(90, t)).toBe("1 Std. 30 Min.");
    expect(formatDuration(0, t)).toBe("0 Min.");
  });

  it("and in English", () => {
    const t = i18n.getFixedT("en");
    expect(formatDuration(90, t)).toBe("1 h 30 min");
  });
});

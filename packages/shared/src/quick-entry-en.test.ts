import { describe, expect, it } from "vitest";

import { parseQuickEntry, parseTime, type QuickEntryContext } from "./quick-entry.js";

const P1 = "018f0000-0000-7000-8000-000000000001";
const ANNA = "018f0000-0000-7000-8000-000000000002";
/** A Monday. */
const context: QuickEntryContext = {
  language: "en",
  today: "2026-11-30",
  now: "10:00",
  projects: [{ id: P1, name: "Client onboarding" }],
  people: [{ id: ANNA, name: "Anna Kern" }],
};
const read = (text: string, more: Partial<QuickEntryContext> = {}) =>
  parseQuickEntry(text, { ...context, ...more });
const day = (words: string) => read(`Report ${words}`).due?.date ?? null;

describe("quick entry in English (B4, J8)", () => {
  it("reads day, time, project, person and priority out of one line", () => {
    expect(read("Tomorrow 9am send offer #client @anna !high")).toMatchObject({
      title: "send offer",
      due: { date: "2026-12-01", time: "09:00" },
      projectId: P1,
      assigneeIds: [ANNA],
      priority: "HIGH",
    });
  });

  it.each([
    ["today", "2026-11-30"],
    ["tonight", "2026-11-30"],
    ["tomorrow", "2026-12-01"],
    ["the day after tomorrow", "2026-12-02"],
    ["by Friday", "2026-12-04"],
    ["on Fri", "2026-12-04"],
    ["due Friday", "2026-12-04"],
    ["this Friday", "2026-12-04"],
    ["next Friday", "2026-12-11"],
    ["Friday next week", "2026-12-11"],
    ["next week", "2026-12-07"],
    ["next week Friday", "2026-12-11"],
    ["the week after next", "2026-12-14"],
    ["Monday", "2026-12-07"],
    ["in 3 days", "2026-12-03"],
    ["in a week", "2026-12-07"],
    ["in two weeks", "2026-12-14"],
    ["12 December", "2026-12-12"],
    ["12th of December", "2026-12-12"],
    ["December 12", "2026-12-12"],
    ["Dec 12th, 2027", "2027-12-12"],
    ["on 3 March", "2027-03-03"],
    ["May 5", "2027-05-05"],
    ["2026-12-24", "2026-12-24"],
    ["24.12.", "2026-12-24"],
    ["by 24/12", "2026-12-24"],
    ["by 12/24", "2026-12-24"],
    ["24/12/2026", "2026-12-24"],
  ])("„%s“ is %s", (words, date) => {
    expect(day(words)).toBe(date);
    expect(read(`Report ${words}`).title).toBe("Report");
  });

  it.each([
    ["at 9", "09:00"],
    ["at 3", "15:00"],
    ["at 9:30", "09:30"],
    ["9am", "09:00"],
    ["9 am", "09:00"],
    ["2:30 pm", "14:30"],
    ["2.30pm", "14:30"],
    ["2 p.m.", "14:00"],
    ["12am", "00:00"],
    ["12pm", "12:00"],
    ["14:00", "14:00"],
    ["by 5pm", "17:00"],
    ["at noon", "12:00"],
    ["9 o’clock", "09:00"],
    ["morning", "08:00"],
    ["afternoon", "15:00"],
    ["evening at 7", "19:00"],
  ])("„tomorrow %s“ is %s", (words, time) => {
    expect(read(`Call Bob tomorrow ${words}`)).toMatchObject({
      title: "Call Bob",
      due: { date: "2026-12-01", time },
    });
  });

  it("puts a time alone on today, or on tomorrow when it is past", () => {
    expect(read("Call Bob at 11").due).toEqual({ date: "2026-11-30", time: "11:00" });
    expect(read("Call Bob at 9").due).toEqual({ date: "2026-12-01", time: "09:00" });
    expect(read("Call Bob this afternoon").due).toEqual({ date: "2026-11-30", time: "15:00" });
  });

  it.each([
    "Support 24/7",
    "Every Friday clean the desk",
    "Prepare the Friday meeting",
    "Black Friday offers",
    "We may 5 times",
    "Cut 1/2 of it",
    "Raise prices by 10 percent",
    "Sell at 10 euros",
    "Meet at 5 places",
    "The sun and the sat nav",
    "Buy 3 apples",
    "Plan for 2027",
    "Send invoice from 3",
    "am Freitag morgen",
  ])("leaves „%s“ alone", (line) => {
    expect(read(line)).toMatchObject({ title: line, due: null, parts: [] });
  });

  it("leaves a part in the title that was turned down", () => {
    expect(read("Report by Friday", { keep: ["by Friday"] })).toMatchObject({
      title: "Report by Friday",
      due: null,
    });
  });

  it("knows the priorities in both languages, and days only in its own", () => {
    expect(read("Report !low").priority).toBe("LOW");
    expect(read("Report !hoch").priority).toBe("HIGH");
    expect(read("Bericht !urgent", { language: "de" }).priority).toBe("HIGH");
    expect(read("Report tomorrow", { language: "de" }).due).toBeNull();
  });

  it("reads half days in a time field", () => {
    expect(parseTime("9am")).toBe("09:00");
    expect(parseTime("2:30 p.m.")).toBe("14:30");
    expect(parseTime("13pm")).toBeNull();
    expect(parseTime("9 Uhr")).toBe("09:00");
  });
});

import { describe, expect, it } from "vitest";

import { DESCRIPTION_MAX, TASK_TITLE_MAX } from "./tasks.js";
import { shareInputSchema, shareTaskBody, shareTaskRequestSchema, taskFromShare } from "./share.js";

// What a share from a phone becomes (H3): always exactly one task.

describe("a share from a phone (H3)", () => {
  it("takes the address alone as the title", () => {
    expect(taskFromShare({ url: "https://example.com/artikel" })).toEqual({
      title: "https://example.com/artikel",
      description: null,
    });
  });

  it("takes the title, with the address on a line of its own", () => {
    expect(taskFromShare({ title: "Ein Artikel", url: "https://example.com/a" })).toEqual({
      title: "Ein Artikel",
      description: "https://example.com/a",
    });
  });

  it("takes the first line of a text, the rest goes into the description", () => {
    expect(taskFromShare({ text: "Einkaufen\nMilch\nBrot" })).toEqual({
      title: "Einkaufen",
      description: "Milch\nBrot",
    });
  });

  it("does not repeat an address that the text holds already", () => {
    expect(
      taskFromShare({ text: "Lesen: https://example.com/x", url: "https://example.com/x" }),
    ).toEqual({ title: "Lesen: https://example.com/x", description: null });
  });

  it("cuts a long title and keeps it whole in the description", () => {
    const long = `${"Wort ".repeat(80)}Ende`;
    const task = taskFromShare({ title: long });
    expect(task.title.length).toBeLessThanOrEqual(TASK_TITLE_MAX);
    expect(task.title.endsWith("…")).toBe(true);
    expect(task.description).toBe(long);
  });

  it("keeps the description within its limit, whatever comes", () => {
    const task = taskFromShare({
      title: "T".repeat(1000),
      text: "x".repeat(20_000),
      url: `https://example.com/${"p".repeat(1950)}`,
    });
    expect(task.description?.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it("refuses what is empty, too long, not a web address, or holds NUL", () => {
    expect(shareInputSchema.safeParse({}).success).toBe(false);
    expect(shareInputSchema.safeParse({ title: "  ", text: "", url: "" }).success).toBe(false);
    expect(shareInputSchema.safeParse({ url: "javascript:alert(1)" }).success).toBe(false);
    expect(shareInputSchema.safeParse({ url: "ftp://example.com/a" }).success).toBe(false);
    expect(shareInputSchema.safeParse({ title: "a".repeat(1001) }).success).toBe(false);
    expect(shareInputSchema.safeParse({ text: "a".repeat(20_001) }).success).toBe(false);
    expect(shareInputSchema.safeParse({ text: "a\u0000b" }).success).toBe(false);
    expect(shareInputSchema.safeParse({ title: "Ja", url: "" }).success).toBe(true);
    // The request of a shortcut: no other key, and "parse" off unless asked for.
    expect(shareTaskRequestSchema.safeParse({ text: "Ja", projectId: "x" }).success).toBe(false);
    expect(shareTaskRequestSchema.parse({ text: "Ja" })).toEqual({ text: "Ja", parse: false });
  });
});

describe("the task a shortcut makes (H3)", () => {
  const clock = { today: "2026-12-01", now: "20:00", language: "de" as const };
  const request = (body: unknown) => shareTaskRequestSchema.parse(body);

  it("takes the title as it is without „parse“", () => {
    expect(shareTaskBody(request({ text: "morgen 9 Uhr Zahnarzt !hoch" }), clock)).toEqual({
      title: "morgen 9 Uhr Zahnarzt !hoch",
    });
  });

  it("reads day, time and priority with „parse“, never a project or a person", () => {
    expect(
      shareTaskBody(
        request({ text: "morgen 9 Uhr Zahnarzt !hoch #Intern @Anna", parse: true }),
        clock,
      ),
    ).toEqual({
      title: "Zahnarzt #Intern @Anna",
      due: { date: "2026-12-02", time: "09:00" },
      priority: "HIGH",
    });
  });

  it("keeps a title that would be empty once read", () => {
    expect(shareTaskBody(request({ title: "morgen", parse: true }), clock)).toEqual({
      title: "morgen",
    });
  });

  it("brings the description along", () => {
    expect(
      shareTaskBody(
        request({ title: "Artikel", url: "https://example.com/a", parse: true }),
        clock,
      ),
    ).toEqual({ title: "Artikel", description: "https://example.com/a" });
  });
});

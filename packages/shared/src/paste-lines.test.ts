import { describe, expect, it } from "vitest";

import { fitDescription, fitTitle, PASTE_LINES_MAX, pastedLines } from "./paste-lines.js";
import { DESCRIPTION_MAX, TASK_TITLE_MAX } from "./tasks.js";

// Pasting several lines (B8, plan step 2): which lines become tasks.

describe("the lines of a pasted text (B8)", () => {
  it("splits at every kind of line end and drops empty lines", () => {
    expect(pastedLines("Angebot\r\nVertrag\rRechnung\n\n  \nMahnung\n")).toEqual([
      "Angebot",
      "Vertrag",
      "Rechnung",
      "Mahnung",
    ]);
    expect(pastedLines("Nur eine Zeile")).toEqual(["Nur eine Zeile"]);
    expect(pastedLines("\n \r\n")).toEqual([]);
  });

  it("drops bullets, boxes of a checklist and numbers with a bracket", () => {
    expect(
      pastedLines(
        "- Eins\n* Zwei\n• Drei\n– Vier\n· Fünf\n- [ ] Sechs\n[x] Sieben\n1) Acht\n12) Neun",
      ),
    ).toEqual(["Eins", "Zwei", "Drei", "Vier", "Fünf", "Sechs", "Sieben", "Acht", "Neun"]);
  });

  it("keeps numbers with a point, which are days, and signs that belong to the text", () => {
    expect(pastedLines("12.12. Termin\n3. Dezember Meeting\n-5 Grad prüfen\n*wichtig*")).toEqual([
      "12.12. Termin",
      "3. Dezember Meeting",
      "-5 Grad prüfen",
      "*wichtig*",
    ]);
  });

  it("turns tabs into spaces, drops controls such as NUL and folds space", () => {
    expect(pastedLines("Spalte A\tSpalte B\nmit\u0000 NUL\u0007\n  viel    Raum  ")).toEqual([
      "Spalte A Spalte B",
      "mit NUL",
      "viel Raum",
    ]);
  });

  it("gives every line, also more than may become tasks at once", () => {
    const text = Array.from({ length: PASTE_LINES_MAX + 1 }, (_, n) => `Zeile ${String(n)}`).join(
      "\n",
    );
    expect(pastedLines(text)).toHaveLength(101);
    expect(PASTE_LINES_MAX).toBe(100);
  });
});

describe("a title and a description that fit (B8, H3)", () => {
  it("keeps a title that fits and cuts a longer one at a space", () => {
    expect(fitTitle("  Kurz  ")).toEqual({ text: "Kurz", cut: false });
    const words = `${"Wort ".repeat(60)}Ende`;
    expect(words.length).toBeGreaterThan(TASK_TITLE_MAX);
    const fitted = fitTitle(words);
    expect(fitted.cut).toBe(true);
    expect(fitted.text.length).toBeLessThanOrEqual(TASK_TITLE_MAX);
    expect(fitted.text).toMatch(/Wort…$/u);
  });

  it("cuts a title without spaces at the limit, never inside a pair of surrogates", () => {
    const fitted = fitTitle("x".repeat(301));
    expect(fitted).toEqual({ text: `${"x".repeat(299)}…`, cut: true });
    const emoji = fitTitle(`${"x".repeat(298)}😀yy`);
    expect(emoji.text).toBe(`${"x".repeat(298)}…`);
    expect(fitTitle("x".repeat(300))).toEqual({ text: "x".repeat(300), cut: false });
  });

  it("cuts a description to its limit, so a line of 25,000 characters still becomes a task", () => {
    const fitted = fitDescription("a".repeat(25_000));
    expect(fitted.cut).toBe(true);
    expect(fitted.text.length).toBe(DESCRIPTION_MAX);
    expect(fitDescription("kurz")).toEqual({ text: "kurz", cut: false });
  });
});

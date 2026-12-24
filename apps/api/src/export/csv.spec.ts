import { describe, expect, it } from "vitest";

import { toCsv } from "./csv.js";

describe("CSV for spreadsheets (F1)", () => {
  it("separates cells with semicolons and lines with CR LF, behind a byte order mark", () => {
    expect(
      toCsv([
        ["Titel", "Fällig am"],
        ["Router tauschen", "2026-11-27"],
      ]),
    ).toBe("\uFEFFTitel;Fällig am\r\nRouter tauschen;2026-11-27\r\n");
  });

  it("quotes cells with semicolons, quotes and line breaks, and doubles the quotes", () => {
    expect(toCsv([["a;b", 'sagt "ja"', "Zeile 1\nZeile 2", "schlicht", ""]])).toBe(
      '\uFEFF"a;b";"sagt ""ja""";"Zeile 1\nZeile 2";schlicht;\r\n',
    );
  });

  it("keeps a cell that begins like a formula from being run by a spreadsheet", () => {
    const [line] = toCsv([["=SUMME(A1:A9)", "+49 123", "-5", "@admin", "\tx", "a=b", "3-4"]])
      .slice(1)
      .split("\r\n");
    expect(line).toBe("'=SUMME(A1:A9);'+49 123;'-5;'@admin;'\tx;a=b;3-4");
    // Also when the cell needs quotes: the apostrophe stands inside them.
    expect(toCsv([['=HYPERLINK("http://x";"y")']])).toBe(
      '\uFEFF"\'=HYPERLINK(""http://x"";""y"")"\r\n',
    );
  });
});

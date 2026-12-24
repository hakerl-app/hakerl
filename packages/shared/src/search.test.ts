import { describe, expect, it } from "vitest";

import {
  SEARCH_MARK_END as E,
  SEARCH_MARK_START as S,
  searchTerms,
  searchWords,
  splitSnippet,
} from "./search.js";

describe("searchWords (G1)", () => {
  it("takes letters and digits, also umlauts", () => {
    expect(searchWords("Router-Tausch (2026)!")).toEqual(["Router", "Tausch", "2026"]);
    expect(searchWords("  Übergabe   größer ")).toEqual(["Übergabe", "größer"]);
  });

  it("leaves nothing of the search syntax", () => {
    expect(searchWords("a & b | !c:* <-> 'd' %_\\")).toEqual(["a", "b", "c", "d"]);
    expect(searchWords("&|!():*'\"%_\\")).toEqual([]);
  });

  it("limits the number and the length of the words", () => {
    expect(searchWords("a b c d e f g h i j")).toHaveLength(8);
    expect(searchWords("x".repeat(100))).toEqual(["x".repeat(40)]);
  });
});

describe("searchTerms (G1)", () => {
  it("takes what stands between spaces", () => {
    expect(searchTerms("  Router   tauschen ")).toEqual(["Router", "tauschen"]);
    expect(searchTerms("Liefertermin 24.12.2026")).toEqual(["Liefertermin", "24.12.2026"]);
    expect(searchTerms("meier@example.com RE-2026 20%")).toEqual([
      "meier@example.com",
      "RE-2026",
      "20%",
    ]);
  });

  it("lets signs alone only separate, unless there is nothing else", () => {
    expect(searchTerms("Router - Tausch & Co")).toEqual(["Router", "Tausch", "Co"]);
    expect(searchTerms("%%")).toEqual(["%%"]);
    expect(searchTerms("( )")).toEqual(["( )"]);
    expect(searchTerms("   ")).toEqual([]);
  });

  it("limits the number and the length of the parts", () => {
    expect(searchTerms("a b c d e f g h i j")).toHaveLength(8);
    expect(searchTerms("x".repeat(100))).toEqual(["x".repeat(60)]);
  });
});

describe("splitSnippet (G1)", () => {
  it("separates the found words from the rest", () => {
    expect(splitSnippet(`Den ${S}Router${E} im Lager ${S}tauschen${E}.`)).toEqual([
      { text: "Den ", found: false },
      { text: "Router", found: true },
      { text: " im Lager ", found: false },
      { text: "tauschen", found: true },
      { text: ".", found: false },
    ]);
  });

  it("copes with no marks, marks at the ends and a missing end mark", () => {
    expect(splitSnippet("Nichts markiert")).toEqual([{ text: "Nichts markiert", found: false }]);
    expect(splitSnippet(`${S}Anfang${E} und ${S}Ende${E}`)).toEqual([
      { text: "Anfang", found: true },
      { text: " und ", found: false },
      { text: "Ende", found: true },
    ]);
    expect(splitSnippet(`offen ${S}bis zum Schluss`)).toEqual([
      { text: "offen ", found: false },
      { text: "bis zum Schluss", found: true },
    ]);
    expect(splitSnippet("")).toEqual([]);
  });
});

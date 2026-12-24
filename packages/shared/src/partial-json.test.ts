import { describe, expect, it } from "vitest";

import { partialJson } from "./partial-json.js";

// Reading an answer of the AI while it is written (spec 6.1).

describe("partialJson", () => {
  it("reads a complete document as it is", () => {
    expect(partialJson('{"a": 1, "b": ["x", "y"]}')).toEqual({ a: 1, b: ["x", "y"] });
    expect(partialJson("[]")).toEqual([]);
    expect(partialJson('"text"')).toBe("text");
  });

  it("shows a string that is still being written up to where it stands", () => {
    expect(partialJson('{"kurzfassung": "Der Router wi')).toEqual({ kurzfassung: "Der Router wi" });
    expect(partialJson('{"kurzfassung": "')).toEqual({ kurzfassung: "" });
    expect(partialJson('{"a": "fertig", "liste": ["eins", "zw')).toEqual({
      a: "fertig",
      liste: ["eins", "zw"],
    });
  });

  it("leaves out what has no value yet", () => {
    expect(partialJson('{"a": "fertig", "offene')).toEqual({ a: "fertig" });
    expect(partialJson('{"a": "fertig", "offenePunkte"')).toEqual({ a: "fertig" });
    expect(partialJson('{"a": "fertig", "offenePunkte":')).toEqual({ a: "fertig" });
    expect(partialJson('{"a": "fertig", "offenePunkte": ')).toEqual({ a: "fertig" });
    expect(partialJson('{"a": "fertig",')).toEqual({ a: "fertig" });
    expect(partialJson('{"liste": ["eins",')).toEqual({ liste: ["eins"] });
    expect(partialJson('{"a": tru')).toEqual({});
    expect(partialJson('{"a": 1, "b": nul')).toEqual({ a: 1 });
    expect(partialJson('{"offene')).toEqual({});
  });

  it("closes what is open, however deep", () => {
    expect(partialJson('{"liste": [')).toEqual({ liste: [] });
    expect(partialJson('{"schritte": [{"titel": "Bestand", "hinweis": "Was ist')).toEqual({
      schritte: [{ titel: "Bestand", hinweis: "Was ist" }],
    });
    expect(partialJson('{"schritte": [{"titel": "Eins"}, {"tit')).toEqual({
      schritte: [{ titel: "Eins" }, {}],
    });
    expect(partialJson('{"a": {"b": {"c": [1, 2')).toEqual({ a: { b: { c: [1, 2] } } });
  });

  it("does not stumble over brackets, commas and quotes inside strings", () => {
    expect(partialJson('{"a": "mit } und ] und , und { drin", "b": "x')).toEqual({
      a: "mit } und ] und , und { drin",
      b: "x",
    });
    expect(partialJson('{"a": "sagt \\"hallo\\" und')).toEqual({ a: 'sagt "hallo" und' });
    expect(partialJson('{"a": "Zeile\\nzwei')).toEqual({ a: "Zeile\nzwei" });
  });

  it("does not end a string in the middle of an escape", () => {
    expect(partialJson('{"a": "Pfad C:\\')).toEqual({ a: "Pfad C:" });
    expect(partialJson('{"a": "Zeichen \\u00')).toEqual({ a: "Zeichen " });
    expect(partialJson('{"a": "Zeichen \\u00e4')).toEqual({ a: "Zeichen ä" });
  });

  it("gives every prefix of a document a reading that only grows", () => {
    const document = JSON.stringify({
      kurzfassung: 'Der Router wird am Freitag getauscht, "wie besprochen".',
      offenePunkte: ["Ersatzgerät bestellen", "Kunden informieren"],
    });
    let longest = 0;
    for (let length = 1; length <= document.length; length += 1) {
      const value = partialJson(document.slice(0, length)) as
        { kurzfassung?: string; offenePunkte?: string[] } | undefined;
      expect(value, document.slice(0, length)).toBeDefined();
      const size = (value?.kurzfassung ?? "").length + (value?.offenePunkte ?? []).join("").length;
      expect(size).toBeGreaterThanOrEqual(longest);
      longest = size;
    }
    expect(partialJson(document)).toEqual(JSON.parse(document));
  });

  it("knows a finished escape from a half one: a backslash that is written out stays", () => {
    // The text so far ends with a complete "\\": the path C:\ in the words of JSON.
    expect(partialJson('{"a": "C:\\\\')).toEqual({ a: "C:\\" });
    expect(partialJson('{"a": "\\\\\\\\server\\\\daten')).toEqual({ a: "\\\\server\\daten" });
    // A written-out backslash followed by "u" is no half \u escape.
    expect(partialJson('{"a": "C:\\\\u')).toEqual({ a: "C:\\u" });
    expect(partialJson('{"a": "C:\\\\ubuntu')).toEqual({ a: "C:\\ubuntu" });
    // Half escapes are still left out, wherever they stand.
    expect(partialJson('{"a": "x\\')).toEqual({ a: "x" });
    expect(partialJson('{"a": "x\\\\\\')).toEqual({ a: "x\\" });
    expect(partialJson('{"a": "x\\u00e')).toEqual({ a: "x" });
    expect(partialJson('{"a": "x\\u00e4')).toEqual({ a: "xä" });
  });

  it("only grows for a text with backslashes too", () => {
    const document = JSON.stringify({
      kurzfassung: "Die Freigabe \\\\server\\daten zieht nach C:\\Users\\update um.",
      offenePunkte: ["Pfad C:\\ubuntu prüfen", "Zeile 1\nZeile 2"],
    });
    let longest = 0;
    for (let length = 1; length <= document.length; length += 1) {
      const value = partialJson(document.slice(0, length)) as
        { kurzfassung?: string; offenePunkte?: string[] } | undefined;
      expect(value, document.slice(0, length)).toBeDefined();
      const size = (value?.kurzfassung ?? "").length + (value?.offenePunkte ?? []).join("").length;
      expect(size, document.slice(0, length)).toBeGreaterThanOrEqual(longest);
      longest = size;
    }
  });

  it("gives nothing for what is not JSON, or not yet anything", () => {
    expect(partialJson("")).toBeUndefined();
    expect(partialJson("Hier ist die Antwort")).toBeUndefined();
    expect(partialJson("   ")).toBeUndefined();
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";

// design guide, "Gestaltung 2": every control is one of the building blocks. Controls of the
// browser look different on every system and do not follow the dark mode cleanly, so they may
// only appear inside the building block that draws its own form around them.
const sources = import.meta.glob<string>(["./**/*.tsx", "!./**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const RULES: { what: string; pattern: RegExp; allowed: string[] }[] = [
  {
    what: 'a box of the browser (<input type="checkbox">)',
    pattern: /type=["']checkbox["']/,
    allowed: ["./components/ui/checkbox.tsx"],
  },
  {
    what: 'a radio button of the browser (<input type="radio">)',
    pattern: /type=["']radio["']/,
    allowed: ["./components/ui/checkbox.tsx"],
  },
  {
    // V10: the date is a building block of its own (components/ui/date-field.tsx). The fields
    // of the browser write the date in the language of the browser, not of the app.
    what: 'a date or time field of the browser (<input type="date">, <input type="time">)',
    pattern: /type=["'](date|time|datetime-local|month|week)["']/,
    allowed: [],
  },
  {
    // V8: the select is a building block of its own (components/ui/select.tsx).
    what: "a select of the browser (<select>, <option>)",
    pattern: /<(select|option|optgroup)\b/,
    allowed: [],
  },
];

describe("source files of the interface", () => {
  it.each(RULES)("contain $what only in its building block", ({ pattern, allowed }) => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const offences = Object.entries(sources)
      .filter(([file, source]) => !allowed.includes(file) && pattern.test(source))
      .map(([file]) => file);
    expect(offences).toEqual([]);
  });
});

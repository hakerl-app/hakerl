// @vitest-environment node
import { describe, expect, it } from "vitest";

// design guide, "Gestaltung 2": type sizes and radii come from the scale in styles/theme.css.
// A size or a radius written out in a component is a new look that nobody decided on.
const sources = import.meta.glob<string>(["./**/*.tsx", "!./**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const RULES: { what: string; pattern: RegExp }[] = [
  {
    // V48: the steps are text-2xs, -xs, -sm, -md, -lg, -xl, -2xl and -3xl.
    what: "a type size outside the scale (text-[13px])",
    pattern: /\btext-\[\d[^\]]*\]/g,
  },
  {
    // V45: 8 px for controls, 12 px for cards, 16 px for dialogs, round for chips.
    what: "a radius outside the scale (rounded-[5px], rounded-2xl, rounded)",
    pattern: /\brounded(?:-[trblse]{1,2})?(?:-(?:\[[^\]]*\]|xs|2xl|3xl|4xl))?(?=[\s"'`:])/g,
  },
];

/** The radii of the scale; every other "rounded…" is an offence. */
const RADIUS = /^rounded(?:-[trblse]{1,2})?-(?:sm|md|lg|xl|full|none)$/;

describe("source files of the interface", () => {
  it.each(RULES)("contain no $what", ({ pattern }) => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const offences: string[] = [];
    for (const [file, source] of Object.entries(sources)) {
      // Comments may name what is not allowed.
      const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      for (const match of code.match(pattern) ?? []) {
        if (!RADIUS.test(match)) offences.push(`${file}: ${match}`);
      }
    }
    expect(offences).toEqual([]);
  });
});

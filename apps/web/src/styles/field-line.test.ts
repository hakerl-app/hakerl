// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");

// W6 (WCAG 1.4.11): the line alone shows where a field is, so it is drawn in the colour of the
// track, which has 3:1 on every surface (packages/shared/src/tokens.contrast.test.ts). The
// colour of lines between areas (--border) has about 1.3:1 and is not used for it.
describe("the line of a field (W6)", () => {
  it("is drawn in the colour of the track, under the pointer darker still", () => {
    const start = css.indexOf("@utility field {");
    const field = css.slice(start, css.indexOf("\n}\n", start));
    expect(field).toContain("box-shadow: inset 0 0 0 1px var(--track);");
    expect(field).toContain("box-shadow: inset 0 0 0 1px var(--muted);");
    expect(field).not.toContain("var(--border)");
  });
});

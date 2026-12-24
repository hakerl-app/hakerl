import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { MIN_SHAPE_CONTRAST, MIN_TEXT_CONTRAST, contrastRatio } from "./contrast.js";
import { PROJECT_COLORS } from "./projects.js";
import { type DesignTokens, requiredContrastPairs, requiredShapePairs } from "./tokens.js";

// In the monorepo this file sits at packages/shared/src; design/tokens.json is three levels up.
const tokensUrl = new URL("../../../design/tokens.json", import.meta.url);
const tokens = JSON.parse(readFileSync(tokensUrl, "utf8")) as DesignTokens;
const pairs = requiredContrastPairs(tokens);

describe("design/tokens.json: contrast of text on surfaces", () => {
  it("covers the expected number of pairs", () => {
    // Per mode: 3 texts x 5 surfaces, 6 pairs per template (danger on soft for C13,
    // text and muted on soft for V72), 1 pair
    // per label; and for a template with its own neutral colours (J7) its 3 texts x 5
    // surfaces once more.
    const own = tokens.templates.filter((template) => template.neutral).length;
    const perMode =
      15 + own * 15 + tokens.templates.length * 6 + Object.keys(tokens.labels.hell).length;
    expect(pairs).toHaveLength(perMode * 2);
    expect(tokens.templates).toHaveLength(7);
    expect(own).toBe(1);
  });

  it.each(pairs)("$id reaches 4.5:1", ({ foreground, background }) => {
    const ratio = contrastRatio(foreground, background);
    expect(
      ratio,
      `${foreground} on ${background} has ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});

describe("design/tokens.json: forms on surfaces", () => {
  const shapes = requiredShapePairs(tokens);

  it("covers the track, the accent and the chart colours of every template on page, sidebar and surface", () => {
    const own = tokens.templates.filter((template) => template.neutral).length;
    // Per mode and surface: the track, the accent and the track of each template with its own
    // neutral colours, and the three parts of a chart (C10) on each template. Per mode and
    // template: the four colours of a project (C15) on five surfaces.
    expect(shapes).toHaveLength(
      2 * 3 * (1 + tokens.templates.length + own + 3 * tokens.templates.length) +
        2 * tokens.templates.length * PROJECT_COLORS.length * 5 +
        // Track and accent on `soft` (V72).
        2 * tokens.templates.length * 2,
    );
  });

  it.each(shapes)("$id reaches 3:1", ({ foreground, background }) => {
    const ratio = contrastRatio(foreground, background);
    expect(
      ratio,
      `${foreground} on ${background} has ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(MIN_SHAPE_CONTRAST);
  });
});

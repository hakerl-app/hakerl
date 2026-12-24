import { describe, expect, it } from "vitest";

import {
  contrastRatio,
  hexToRgbString,
  meetsTextContrast,
  parseHex,
  relativeLuminance,
} from "./contrast.js";

describe("parseHex", () => {
  it("reads six-digit and three-digit notation in any letter case", () => {
    expect(parseHex("#1F5FD1")).toEqual({ r: 31, g: 95, b: 209 });
    expect(parseHex("#1f5fd1")).toEqual({ r: 31, g: 95, b: 209 });
    expect(parseHex("#0af")).toEqual({ r: 0, g: 170, b: 255 });
  });

  it.each(["1F5FD1", "#1F5FD", "#GGGGGG", "#1F5FD1FF", "rgb(0, 0, 0)", ""])(
    "rejects %j",
    (input) => {
      expect(() => parseHex(input)).toThrow(/Not a hex colour/);
    },
  );
});

describe("hexToRgbString", () => {
  it("matches the format of getComputedStyle", () => {
    expect(hexToRgbString("#F4F5F7")).toBe("rgb(244, 245, 247)");
  });
});

describe("relativeLuminance", () => {
  it("is 0 for black and 1 for white", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#FFFFFF")).toBeCloseTo(1, 10);
  });

  it("weights the channels as WCAG defines", () => {
    expect(relativeLuminance("#FF0000")).toBeCloseTo(0.2126, 10);
    expect(relativeLuminance("#00FF00")).toBeCloseTo(0.7152, 10);
    expect(relativeLuminance("#0000FF")).toBeCloseTo(0.0722, 10);
  });
});

describe("contrastRatio", () => {
  it("is 21 for black on white and 1 for equal colours", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 10);
    expect(contrastRatio("#56606D", "#56606D")).toBe(1);
  });

  it("does not depend on the order of the colours", () => {
    expect(contrastRatio("#161A20", "#F4F5F7")).toBe(contrastRatio("#F4F5F7", "#161A20"));
  });

  // Published reference values: #767676 is the lightest grey that passes AA on white, #777777 fails.
  it("matches known reference values", () => {
    expect(contrastRatio("#767676", "#FFFFFF")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
    expect(contrastRatio("#0000FF", "#FFFFFF")).toBeCloseTo(8.59, 2);
  });

  it("accepts parsed colours as well as hex strings", () => {
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(21, 10);
  });
});

describe("meetsTextContrast", () => {
  it("uses 4.5:1 unless another minimum is given", () => {
    expect(meetsTextContrast("#767676", "#FFFFFF")).toBe(true);
    expect(meetsTextContrast("#777777", "#FFFFFF")).toBe(false);
    expect(meetsTextContrast("#777777", "#FFFFFF", 3)).toBe(true);
  });
});

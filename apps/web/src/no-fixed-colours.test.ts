// @vitest-environment node
import { describe, expect, it } from "vitest";

// design guide: components contain no fixed colour value; every colour comes from the tokens.
const sources = import.meta.glob<string>(["./**/*.{ts,tsx,css}", "!./**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});

const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/gi;

/** Files that may contain literal colours, with the reason. */
const ALLOWED: Record<string, RegExp> = {
  // Generated from design/tokens.json: this is where the token values live.
  "./styles/tokens.css": /.*/,
  // Black and white for scrims; color-mix in oklch is a colour space name, not a colour.
  "./styles/theme.css": /^(#000|#fff)$/i,
  // A QR code is black on white in every theme: that is what a camera reads (I4).
  "./auth/qr-code.tsx": /^(#000000|#ffffff)$/i,
  // The mark of Microsoft keeps its four colours in every theme: Microsoft asks for it on a
  // button that signs in with a Microsoft account (F2).
  "./auth/microsoft-mark.tsx": /^#(f25022|7fba00|00a4ef|ffb900)$/i,
  // The small copy of a cover as JPEG lies on white, so that transparent parts do not turn
  // black (C15): a file, not the interface.
  "./tasks/cover-image.ts": /^#ffffff$/i,
};

describe("source files", () => {
  it("contain no literal colours outside the generated tokens", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
    const offences: string[] = [];
    for (const [file, source] of Object.entries(sources)) {
      for (const match of source.match(COLOUR) ?? []) {
        if (!ALLOWED[file]?.test(match)) offences.push(`${file}: ${match}`);
      }
    }
    expect(offences).toEqual([]);
  });
});

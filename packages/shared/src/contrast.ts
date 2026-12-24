/**
 * WCAG 2.x contrast helpers. No dependencies, usable in Node and in the browser.
 * Reference: https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
 */

export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Minimum contrast for normal-sized text (WCAG 1.4.3, level AA). */
export const MIN_TEXT_CONTRAST = 4.5;
/** Minimum contrast for a form that has to be seen: frame, track, fill (WCAG 1.4.11). */
export const MIN_SHAPE_CONTRAST = 3;

const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Parses "#RGB" or "#RRGGBB". Throws on anything else so that typos in tokens fail loudly. */
export function parseHex(hex: string): Rgb {
  if (!HEX_PATTERN.test(hex)) {
    throw new Error(`Not a hex colour: "${hex}"`);
  }
  const digits = hex.slice(1);
  const full =
    digits.length === 3
      ? digits
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : digits;
  const value = Number.parseInt(full, 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

/** Formats a hex colour the way getComputedStyle() reports opaque colours: "rgb(r, g, b)". */
export function hexToRgbString(hex: string): string {
  const { r, g, b } = parseHex(hex);
  return `rgb(${r}, ${g}, ${b})`;
}

function linearize(channel: number): number {
  const srgb = channel / 255;
  // WCAG prints the threshold as 0.03928, sRGB defines 0.04045. No 8-bit value lies between them.
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance between 0 (black) and 1 (white). */
export function relativeLuminance(colour: Rgb | string): number {
  const { r, g, b } = typeof colour === "string" ? parseHex(colour) : colour;
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/** Contrast ratio between 1 and 21. The order of the two colours does not matter. */
export function contrastRatio(first: Rgb | string, second: Rgb | string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

/** True when the pair is readable as normal text. Compares the unrounded ratio, as WCAG demands. */
export function meetsTextContrast(
  foreground: Rgb | string,
  background: Rgb | string,
  minimum: number = MIN_TEXT_CONTRAST,
): boolean {
  return contrastRatio(foreground, background) >= minimum;
}

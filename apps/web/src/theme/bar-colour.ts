/** A computed colour as #rrggbb; null for one that is see-through or not understood. */
export function toHex(colour: string): string | null {
  const rgb = /^rgb\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*\)$/.exec(colour);
  // The result of color-mix() is written like this, with parts from 0 to 1.
  const srgb = /^color\(srgb\s+(-?[\d.e-]+)\s+(-?[\d.e-]+)\s+(-?[\d.e-]+)\s*\)$/.exec(colour);
  const parts = rgb?.slice(1).map(Number) ?? srgb?.slice(1).map((part) => Number(part) * 255);
  if (!parts || parts.some((part) => !Number.isFinite(part))) return null;
  const hex = parts.map((part) =>
    Math.round(Math.min(255, Math.max(0, part)))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${hex.join("")}`;
}

/**
 * Gives the system bars the colour the page has at its upper edge (V74), with the colour
 * template, the mode and the picture as chosen in the app, not only as the device has them.
 */
export function syncBarColour(): void {
  const edge = document.querySelector("[data-page-edge]");
  const colour = edge ? toHex(getComputedStyle(edge).backgroundColor) : null;
  if (!colour) return;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute("content", colour);
  }
}

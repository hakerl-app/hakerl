import { useEffect } from "react";

import { syncBarColour } from "./bar-colour";

/**
 * The upper edge of the page in one solid colour (V74). Safari from iOS 26 on takes the colour
 * for the strip around the clock and the Dynamic Island from a fixed element at the upper edge
 * that is as wide as the page and more than 10px high; without one it lays a veil over the
 * page. Safari asks what lies on top at the middle of the upper edge, 4px down: the element
 * has to stand before the page (V77), behind it nobody finds it. Where the menu is a column of
 * its own it is cut to the shape of its text, of which there is none: Safari still reads the
 * colour, and the menu stays as it is. Older versions and Android go by the meta tag, which
 * gets the same colour.
 */
export function PageEdge() {
  useEffect(() => {
    syncBarColour();
  }, []);
  return (
    <div
      aria-hidden="true"
      data-page-edge
      className="pointer-events-none fixed inset-x-0 top-0 z-30 hidden h-[max(var(--inset-top),11px)] bg-(--page) md:bg-clip-text pointer-coarse:block print:hidden"
    />
  );
}

import type { Page } from "@playwright/test";

/**
 * What stands on top of something else, or outside of the display (V79): two texts over each
 * other, two controls over each other, a text beyond the edge. What a window covers is not
 * judged, nor what is only there for screen readers.
 */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    interface Piece {
      element: Element;
      text: string;
      left: number;
      top: number;
      right: number;
      bottom: number;
    }
    const found = new Set<string>();
    const short = (text: string) => text.trim().replace(/\s+/g, " ").slice(0, 60);

    /** The box cut to what its scrolling or clipping ancestors show; null when nothing is left. */
    const shown = (element: Element, box: DOMRect | Piece, own: boolean) => {
      let { left, top, right, bottom } = box;
      let position = own ? "static" : getComputedStyle(element).position;
      for (let up = own ? element : element.parentElement; up; up = up.parentElement) {
        // What is fixed is cut by nothing above it; what is placed, only by its frame.
        if (position === "fixed") break;
        const style = getComputedStyle(up);
        if (position === "absolute" && style.position === "static") continue;
        if (style.overflowX !== "visible" || style.overflowY !== "visible") {
          const frame = up.getBoundingClientRect();
          left = Math.max(left, frame.left);
          right = Math.min(right, frame.right);
          top = Math.max(top, frame.top);
          bottom = Math.min(bottom, frame.bottom);
        }
        position = style.position;
      }
      return right - left > 2 && bottom - top > 2 ? { left, top, right, bottom } : null;
    };
    const visible = (element: Element) =>
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const solid = (element: Element) => {
      const style = getComputedStyle(element);
      if (style.backgroundImage !== "none") return true;
      const colour = style.backgroundColor;
      const alpha = /[,/]\s*([\d.]+%?)\s*\)$/.exec(colour)?.[1];
      if (colour === "transparent" || colour === "rgba(0, 0, 0, 0)") return false;
      return (
        !(colour.startsWith("rgba") || colour.includes("/")) ||
        Number.parseFloat(alpha ?? "1") > 0.5
      );
    };
    /** Whether something solid lies between the two at this point: then one covers the other. */
    const covered = (a: Element, b: Element, x: number, y: number) => {
      const stack = document.elementsFromPoint(x, y);
      const both = stack.filter((element) => element.contains(a) && element.contains(b));
      const over = stack.slice(0, both[0] ? stack.indexOf(both[0]) : stack.length);
      return over.some((element) => solid(element));
    };

    // Also what takes no click covers what is below it, and is found this way.
    const all = document.createElement("style");
    all.textContent = "*, *::before, *::after { pointer-events: auto !important }";
    document.head.append(all);

    const { innerWidth: width, innerHeight: height } = window;
    const texts: Piece[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      const text = short(node.textContent ?? "");
      if (!element || text === "" || !visible(element)) continue;
      if (element.closest("svg, script, style, [data-merge-target], [data-drag-overlay]")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const box of range.getClientRects()) {
        const cut = shown(element, box, true);
        if (!cut || cut.top >= height || cut.bottom <= 0) continue;
        // The letters themselves, without the air of the line above and below them.
        const air = (box.bottom - box.top) * 0.2;
        const piece = { element, text, ...cut };
        piece.top = Math.max(cut.top, box.top + air);
        piece.bottom = Math.min(cut.bottom, box.bottom - air);
        if (piece.bottom - piece.top < 3) continue;
        texts.push(piece);
        if (piece.right > width + 1 || piece.left < -1) found.add(`beyond the edge: "${text}"`);
      }
    }
    const controls: Piece[] = [];
    for (const element of document.querySelectorAll(
      "a[href], button, input, textarea, [role=combobox], [role=switch]",
    )) {
      if (!visible(element)) continue;
      const box = element.getBoundingClientRect();
      const cut = shown(element, box, false);
      if (!cut || box.width < 4 || box.height < 4) continue;
      const label = element.getAttribute("aria-label") ?? element.textContent;
      controls.push({ element, text: short(label) || element.tagName, ...cut });
    }
    const compare = (kind: string, pieces: Piece[]) => {
      pieces.forEach((a, index) => {
        for (const b of pieces.slice(index + 1)) {
          if (a.element === b.element) continue;
          if (
            kind === "controls" &&
            (a.element.contains(b.element) || b.element.contains(a.element))
          )
            continue;
          const left = Math.max(a.left, b.left);
          const right = Math.min(a.right, b.right);
          const top = Math.max(a.top, b.top);
          const bottom = Math.min(a.bottom, b.bottom);
          if (right - left < 2 || bottom - top < 2) continue;
          const x = (left + right) / 2;
          const y = (top + bottom) / 2;
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          if (covered(a.element, b.element, x, y)) continue;
          found.add(`${kind} over each other: "${a.text}" and "${b.text}"`);
        }
      });
    };
    compare("texts", texts);
    compare("controls", controls);
    all.remove();
    return [...found];
  });
}

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

import { layoutProblems } from "./layout.js";

/**
 * Whether axe runs in this browser. In the Firefox of Playwright its scripts and the ones of
 * the test runner together end the page with a crash; the same steps without axe pass. What
 * axe looks at does not depend on the engine: Chromium and WebKit check it.
 */
export const HAS_AXE = process.env["E2E_BROWSER"] !== "firefox";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Waits until what is moving on the page has come to rest: a dialog that fades in is judged
 * as it stands, not half-way through. Movement without an end (a spinner) is not waited for.
 */
export async function atRest(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === "running" &&
            animation.effect?.getComputedTiming().iterations !== Infinity,
        )
        .map((animation) =>
          animation.finished.then(
            () => undefined,
            () => undefined,
          ),
        ),
    ),
  );
}

/**
 * Fails with the offending elements when axe finds a WCAG 2 A/AA violation, or when something
 * stands on top of something else.
 */
export async function expectNoAccessibilityViolations(page: Page): Promise<void> {
  await atRest(page);
  // A look at the page as it stands: nothing over each other, nothing beyond the edge (V79).
  expect(await layoutProblems(page)).toEqual([]);
  if (!HAS_AXE) return;
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" | ")}`),
  ).toEqual([]);
}

/**
 * Visible links, buttons, fields and option labels whose touch area is smaller than 44px.
 *
 * The touch area is not always the visible form: with a fine pointer a control is 36px high and
 * its ::before reaches 4px beyond it above and below (design guide, "Gestaltung 2"). The
 * area counts, so the reach of ::before and ::after is added.
 */
export async function tooSmallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const MIN = 44;
    const offences: string[] = [];
    const selector =
      "a[href], button, [role=combobox], [role=switch], input:not([type=checkbox]):not([type=radio]), label:has(input)";
    /** How far a pseudo-element reaches beyond its element, above plus below, in px. */
    const reach = (element: Element, pseudo: "::before" | "::after") => {
      const style = getComputedStyle(element, pseudo);
      if (style.content === "none" || style.position !== "absolute") return 0;
      const top = Number.parseFloat(style.top);
      const bottom = Number.parseFloat(style.bottom);
      return Math.max(
        0,
        -(Number.isFinite(top) ? top : 0) - (Number.isFinite(bottom) ? bottom : 0),
      );
    };
    for (const element of document.querySelectorAll(selector)) {
      const box = element.getBoundingClientRect();
      // Skip what is not rendered and the skip link, which is only visible while focused.
      if (box.width <= 1 || box.height <= 1) continue;
      const height = box.height + Math.max(reach(element, "::before"), reach(element, "::after"));
      if (height < MIN - 0.5) {
        offences.push(
          `${element.textContent.trim() || (element.ariaLabel ?? element.tagName)}: ${height}px`,
        );
      }
    }
    return offences;
  });
}

/**
 * How far the page reaches beyond the right edge, in px (0 when it fits). On a phone the area
 * above the bar scrolls, not the window, so both are measured.
 */
export async function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const area = document.querySelector("[data-page-scroll]");
    return Math.max(
      root.scrollWidth - root.clientWidth,
      area ? area.scrollWidth - area.clientWidth : 0,
    );
  });
}

/** How far the page is scrolled down: the area above the bar on a phone, else the window. */
export async function pageScroll(page: Page): Promise<number> {
  return page.evaluate(() => {
    const area = document.querySelector("[data-page-scroll]");
    return area && getComputedStyle(area).overflowY !== "visible" ? area.scrollTop : window.scrollY;
  });
}

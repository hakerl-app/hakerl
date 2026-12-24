import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { appPages } from "../support/pages.js";

// Accessibility (J4, docs/BARRIEREFREIHEIT.md): WCAG 2.2 AA and the stricter rules of
// rules, checked in Chromium. Every page and the important dialogs, light and dark, on
// desktop and phone: axe, targets of 44 px, nothing beyond the edge. Then the checks axe does
// not make: a walk with the keyboard (a visible focus that nothing covers, 2.4.7 and 2.4.11),
// forced colours (fields keep their border, the focus its outline), a width of 320 px
// (1.4.10), text at 200 % (1.4.4) and more space in the text (1.4.12). The list of pages is
// shared with the style inventory (support/pages.ts).

async function signInAsAdmin(page: Page): Promise<string> {
  expect(
    (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
  ).toBe(200);
  const projects = (await (await page.request.get("/api/projects")).json()) as {
    id: string;
    name: string;
  }[];
  const demo = projects.find((project) => project.name === "Kunden-Onboarding");
  expect(demo).toBeDefined();
  return demo?.id ?? "";
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator("header h1")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

/** What is wrong with the focused element: no visible focus, or something covers it. */
async function focusProblem(page: Page, forced: boolean): Promise<string | null> {
  return page.evaluate((forcedColors) => {
    const focused = document.activeElement;
    if (!focused || focused === document.body) return null;
    // In a list that keeps the focus on its field, the active entry is where the keyboard is.
    const active = focused.getAttribute("aria-activedescendant");
    const element = (active ? document.getElementById(active) : null) ?? focused;
    const name = (
      element.getAttribute("aria-label") ??
      (element.textContent.trim().slice(0, 40) || element.tagName)
    ).replaceAll(/\s+/g, " ");
    const label = `${element.tagName.toLowerCase()} „${name}“`;
    // A ring: an outline, or (outside forced colours) a shadow, on the element or on the
    // nearest two ancestors, which draw the ring for a hidden input. Not the shadow of the
    // menu, list or window the element stands in.
    const ringOf = (node: Element) => {
      const style = getComputedStyle(node);
      const outline = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 1;
      const shadow =
        (!forcedColors || style.forcedColorAdjust === "none") && style.boxShadow !== "none";
      return outline || shadow;
    };
    let ring = false;
    for (
      let node: Element | null = element, depth = 0;
      node && depth < 3;
      node = node.parentElement, depth++
    ) {
      if (
        depth > 0 &&
        node.matches("[role=menu], [role=listbox], [role=dialog], [role=alertdialog]")
      ) {
        break;
      }
      if (ringOf(node)) {
        ring = true;
        break;
      }
    }
    if (!ring) return `${label}: kein sichtbarer Fokus`;
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return null;
    const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
    const y = Math.min(Math.max(box.top + box.height / 2, 0), innerHeight - 1);
    if (box.bottom < 0 || box.top > innerHeight) return `${label}: außerhalb des Bildes`;
    // A control only for the keyboard takes no clicks (pointer-events: none), but it is seen:
    // for the look at what lies on top it counts like any other.
    const before = (element as HTMLElement).style.pointerEvents;
    (element as HTMLElement).style.pointerEvents = "auto";
    const hit = document.elementFromPoint(x, y);
    (element as HTMLElement).style.pointerEvents = before;
    if (hit && hit !== element && !element.contains(hit) && !hit.contains(element)) {
      const by = hit.closest("header, nav, footer, [role=dialog], [role=toolbar]") ?? hit;
      return `${label}: verdeckt von ${by.tagName.toLowerCase()}`;
    }
    return null;
  }, forced);
}

/** Walks through the page with Tab and collects every stop with a problem. */
async function walk(page: Page, stops = 30, forced = false): Promise<string[]> {
  const problems = new Set<string>();
  await page.locator("body").press("Tab");
  for (let step = 0; step < stops; step++) {
    // What the page does after the focus moved (rolling a table) comes in the next frame.
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(resolve);
          });
        }),
    );
    const problem = await focusProblem(page, forced);
    if (problem) problems.add(problem);
    await page.keyboard.press("Tab");
  }
  return [...problems];
}

/** Fields that lose their border in forced colours: drawn with a shadow, which goes there. */
async function fieldsWithoutBorder(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    // Fields, and the drawn marks of boxes, radio buttons, tiles and switches.
    const selector =
      "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not(.sr-only), textarea, [role=combobox], [role=switch], [data-mark=box], [data-mark=check], [data-mark=radio], [data-mark=tile]";
    const found: string[] = [];
    for (const element of document.querySelectorAll(selector)) {
      const box = element.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      // A line around the field or around the line it stands in (the quick entry), two
      // levels up at most. A shadow stays only where the page keeps its own colours
      // (forced-color-adjust: none).
      const framed = (node: Element) => {
        const style = getComputedStyle(node);
        const border =
          style.borderTopStyle !== "none" && Number.parseFloat(style.borderTopWidth) >= 1;
        const outline = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 1;
        const shadow = style.forcedColorAdjust === "none" && style.boxShadow !== "none";
        // A chosen mark and a switch that is on are filled in the highlight colour instead.
        const filled =
          (node.hasAttribute("data-mark") || node.getAttribute("role") === "switch") &&
          style.forcedColorAdjust === "none" &&
          style.backgroundColor !== "rgba(0, 0, 0, 0)";
        return border || outline || shadow || filled;
      };
      let line = false;
      for (
        let node: Element | null = element, depth = 0;
        node && depth < 3;
        node = node.parentElement, depth++
      ) {
        if (framed(node)) {
          line = true;
          break;
        }
      }
      if (!line) {
        const name =
          element.getAttribute("aria-label") ?? element.getAttribute("name") ?? element.tagName;
        found.push(name);
      }
    }
    return found;
  });
}

const SPACING = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }`;

for (const scheme of ["light", "dark"] as const) {
  test(`every page meets WCAG AA in axe, with targets of 44 px (J4, ${scheme})`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.emulateMedia({ colorScheme: scheme });
    const project = await signInAsAdmin(page);
    const problems: string[] = [];
    for (const path of appPages(project)) {
      await open(page, path);
      try {
        await expectNoAccessibilityViolations(page);
      } catch (error) {
        problems.push(`${path}: ${error instanceof Error ? error.message.slice(0, 600) : ""}`);
      }
      for (const small of await tooSmallTargets(page)) problems.push(`${path}: ${small}`);
      const overflow = await pageOverflow(page);
      if (overflow > 0) problems.push(`${path}: ${String(overflow)} px über den Rand`);
    }
    expect(problems).toEqual([]);
  });
}

test("the focus stays visible and uncovered on a walk with the keyboard (J4, 2.4.7, 2.4.11)", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const project = await signInAsAdmin(page);
  const problems: string[] = [];
  for (const path of [
    "/my-day",
    "/inbox",
    `/projects/${project}`,
    `/projects/${project}?ansicht=tabelle`,
    `/projects/${project}/settings`,
    "/settings/security",
    "/settings/users",
  ]) {
    await open(page, path);
    for (const problem of await walk(page)) problems.push(`${path}: ${problem}`);
  }
  // A menu, walked with the arrow keys.
  await open(page, "/settings/users");
  await page
    .getByRole("button", { name: /^Menü für / })
    .first()
    .click();
  await expect(page.getByRole("menu")).toBeVisible();
  for (let step = 0; step < 3; step++) {
    await page.keyboard.press("ArrowDown");
    const problem = await focusProblem(page, false);
    if (problem) problems.push(`Menü der Zeile: ${problem}`);
  }
  await page.keyboard.press("Escape");
  // A list of choices, walked with the arrow keys: the field keeps the focus.
  await open(page, `/projects/${project}/settings`);
  await page.getByRole("combobox", { name: "Kunde" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  // On a phone the list slides in from below: measured once it stands.
  await atRest(page);
  for (let step = 0; step < 2; step++) {
    await page.keyboard.press("ArrowDown");
    const problem = await focusProblem(page, false);
    if (problem) problems.push(`Auswahl „Kunde“: ${problem}`);
  }
  await page.keyboard.press("Escape");
  expect(problems).toEqual([]);
});

test("fields keep their border and the focus its outline in forced colours (J4, 1.4.11)", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "Safari has no forced colours.");
  test.setTimeout(300_000);
  await page.emulateMedia({ forcedColors: "active" });
  const project = await signInAsAdmin(page);
  const problems: string[] = [];
  for (const path of [
    "/my-day",
    `/projects/${project}`,
    `/projects/${project}/settings`,
    "/settings/work",
    "/settings/profile",
    "/settings/security",
    "/settings/system",
    "/projects/new",
  ]) {
    await open(page, path);
    for (const field of await fieldsWithoutBorder(page)) problems.push(`${path}: ${field}`);
    for (const problem of await walk(page, 20, true)) problems.push(`${path}: ${problem}`);
  }
  expect(problems).toEqual([]);
});

test("every page fits 320 px, text at 200 % and more space in the text (J4, 1.4.4, 1.4.10, 1.4.12)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "sets its own sizes");
  test.setTimeout(400_000);
  const project = await signInAsAdmin(page);
  const problems: string[] = [];
  const check = async (what: string, width: number, css: string | null) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of appPages(project)) {
      await open(page, path);
      if (css) await page.addStyleTag({ content: css });
      await atRest(page);
      const overflow = await pageOverflow(page);
      if (overflow > 0) problems.push(`${what}, ${path}: ${String(overflow)} px über den Rand`);
    }
  };
  await check("320 px", 320, null);
  // Zoom to 200 % in a window of 1280 px: the page has 640 px, everything twice as large.
  await check("Zoom 200 %", 640, null);
  await check("Textabstand", 1280, SPACING);
  expect(problems).toEqual([]);
});

test("the pages without the app around them meet WCAG AA (J4)", async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  const judge = async (where: string) => {
    await atRest(page);
    try {
      await expectNoAccessibilityViolations(page);
    } catch (error) {
      problems.push(`${where}: ${error instanceof Error ? error.message.slice(0, 600) : ""}`);
    }
    for (const small of await tooSmallTargets(page)) problems.push(`${where}: ${small}`);
    for (const problem of await walk(page, 12)) problems.push(`${where}: ${problem}`);
  };
  // Signing in, and the first sign-in with a temporary password.
  await signInAsAdmin(page);
  const email = `zugang-${String(Date.now())}@hakerl.example`;
  const created = (await (
    await page.request.post("/api/users", {
      headers: CSRF,
      data: { email, name: "Zora Zugang", role: "MEMBER" },
    })
  ).json()) as { temporaryPassword: string };
  await page.goto("/gibt-es-nicht");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await judge("Fehlerseite");
  await page.request.post("/api/auth/logout", { headers: CSRF });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
  await judge("/login");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort").fill(created.temporaryPassword);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Passwort ändern" })).toBeVisible();
  await judge("/change-password");
  expect(problems).toEqual([]);
});

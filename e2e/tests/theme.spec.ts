import { HAS_AXE } from "../support/checks.js";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";

import { CSRF, expect, test } from "../support/fixtures.js";
import { openProjectMenu } from "../support/project-menu.js";
import { COMBINATIONS, expectedColours } from "../support/theme.js";

// One PNG per project and combination; CI uploads this folder as an artifact.
const SCREENSHOT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "screenshots");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

type Check = readonly [name: string, locator: Locator, property: string, expected: string];

/** Reads all computed values first, then compares them as one object: one diff shows everything. */
async function expectColours(checks: Check[]): Promise<void> {
  const actual: Record<string, string> = {};
  const expected: Record<string, string> = {};
  for (const [name, locator, property, value] of checks) {
    actual[name] = await locator.evaluate(
      (element, cssProperty) => getComputedStyle(element).getPropertyValue(cssProperty),
      property,
    );
    expected[name] = value;
  }
  expect(actual).toEqual(expected);
}

async function expectNoAccessibilityViolations(page: Page): Promise<void> {
  if (!HAS_AXE) return;
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations.map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.html).join(" | ")}`),
  ).toEqual([]);
}

for (const { template, name, mode } of COMBINATIONS) {
  test.describe(`${name}, ${mode}`, () => {
    test.beforeEach(async ({ setTheme }) => {
      await setTheme({ template, mode });
    });

    test("empty checks and boxes have a frame in --track and no fill (V40)", async ({
      page,
    }, testInfo) => {
      const colours = expectedColours(template, mode);
      // What the eye sees of an empty check: the drawn part next to its hidden input.
      const empty = (scope: Locator) =>
        scope
          .locator("input[type=checkbox]:not(:checked) + span")
          .first()
          .evaluate((element) => {
            const style = getComputedStyle(element);
            return { fill: style.backgroundColor, frame: style.boxShadow };
          });
      // A board of this test alone, with one open card.
      const { id } = (await (
        await page.request.post("/api/projects", {
          headers: CSRF,
          data: { name: `Kästchen ${template} ${mode} ${Date.now()}`, visibility: "PRIVATE" },
        })
      ).json()) as { id: string };
      await page.request.post(`/api/projects/${id}/tasks`, {
        headers: CSRF,
        data: { title: "Leeres Kästchen" },
      });
      await page.goto(`/projects/${id}`);
      // The round check of a card.
      await expect(page.getByRole("checkbox", { name: /^Erledigt: / }).first()).toBeVisible();
      const round = await empty(page.getByRole("main"));
      expect(round.fill).toBe("rgba(0, 0, 0, 0)");
      expect(round.frame).toContain(colours.track);
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOT_DIR, `${testInfo.project.name}-${template}-${mode}-checks.png`),
      });
      // The square box, in the dialog of a copy.
      const menu = await openProjectMenu(page);
      await menu.getByRole("menuitem", { name: "Kopieren …" }).click();
      const dialog = page.getByRole("dialog", { name: "Kopie anlegen" });
      await expect(dialog.getByRole("checkbox").first()).not.toBeChecked();
      const square = await empty(dialog);
      expect(square.fill).toBe("rgba(0, 0, 0, 0)");
      expect(square.frame).toContain(colours.track);
    });

    test("the start page shows the base layout in the template colours", async ({
      page,
    }, testInfo) => {
      const colours = expectedColours(template, mode);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-template", template);
      await expect(page.locator("html")).toHaveAttribute("data-mode", mode);

      const banner = page.getByRole("banner");
      const checks: Check[] = [
        ["page background", page.locator("body"), "background-color", colours.bg],
        ["page text", page.locator("body"), "color", colours.text],
        // The header has no area and no frame of its own (V20): it stands on the page.
        ["header surface", banner, "background-color", "rgba(0, 0, 0, 0)"],
        ["header border", banner, "border-bottom-width", "0px"],
        ["title", page.getByRole("heading", { level: 1 }), "color", colours.text],
        [
          "date line of the day",
          page.getByRole("banner").getByText(/ · \d+ offen$/),
          "color",
          colours.muted,
        ],
      ];

      await expectColours(checks);
      // No line above the title (V21): the title is the first thing in its place.
      await expect(banner.getByText("Ansichten")).toHaveCount(0);
      await expectNoAccessibilityViolations(page);

      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOT_DIR, `${testInfo.project.name}-${template}-${mode}.png`),
      });

      // Navigation: a fixed column on the desktop, a drawer on phones (open it first; while it
      // is open the rest of the page is hidden from assistive technology).
      const navChecks: Check[] = [];
      if (testInfo.project.name === "phone") {
        await page.getByRole("button", { name: "Menü öffnen" }).click();
        const drawer = page.getByRole("dialog", { name: "Hauptmenü" });
        await expect(drawer).toBeVisible();
        navChecks.push(["drawer surface", drawer, "background-color", colours.side]);
      } else {
        navChecks.push([
          "sidebar surface",
          page.locator("aside"),
          "background-color",
          colours.side,
        ]);
      }
      const nav = page.getByRole("navigation", { name: "Hauptmenü" });
      const active = nav.getByRole("link", { name: "Mein Tag" });
      const newTask = nav.getByRole("button", { name: "Neue Aufgabe" });
      navChecks.push(
        ["active row", active, "background-color", colours.soft],
        ["active row text", active, "color", colours.softText],
        [
          "other row text",
          nav.getByRole("link", { name: "Meine Aufgaben" }),
          "color",
          colours.text,
        ],
        ["primary button", newTask, "background-color", colours.accent],
        ["primary button text", newTask, "color", colours.onAccent],
        ["section heading", nav.getByRole("heading", { name: "Projekte" }), "color", colours.muted],
      );
      await expectColours(navChecks);
      await expect(active).toHaveAttribute("aria-current", "page");
      if (testInfo.project.name === "phone") {
        await expectNoAccessibilityViolations(page);
      }
    });

    test("the appearance settings are readable and preview every template", async ({ page }) => {
      await page.goto("/settings/appearance");
      const templates = page.getByRole("group", { name: "Farbtemplate" });
      await expect(templates.getByRole("radio")).toHaveCount(7);
      await expect(templates.getByRole("radio", { name: new RegExp(name) })).toBeChecked();

      // Each tile renders with its own template colours in the current mode.
      const checks: Check[] = [];
      for (const other of COMBINATIONS.filter((combination) => combination.mode === mode)) {
        const tile = templates.locator(`label[data-template="${other.template}"]`);
        const colours = expectedColours(other.template, mode);
        checks.push(
          [
            `${other.template} button sample`,
            tile.getByText("Schaltfläche"),
            "background-color",
            colours.accent,
          ],
          [
            `${other.template} button text`,
            tile.getByText("Schaltfläche"),
            "color",
            colours.onAccent,
          ],
          [
            `${other.template} chip sample`,
            tile.getByText("Auswahl"),
            "background-color",
            colours.soft,
          ],
          [`${other.template} chip text`, tile.getByText("Auswahl"), "color", colours.softText],
        );
      }
      await expectColours(checks);
      await expectNoAccessibilityViolations(page);
    });
  });
}

test.describe("mode System (J1)", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`follows a ${scheme} device`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await expect(page.locator("html")).not.toHaveAttribute("data-mode");
      const colours = expectedColours("stahlblau", scheme);
      await expectColours([
        ["page background", page.locator("body"), "background-color", colours.bg],
        ["page text", page.locator("body"), "color", colours.text],
      ]);
    });
  }

  test("an explicit mode wins over the device", async ({ page, setTheme }) => {
    await setTheme({ mode: "light" });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    // On the first visit the account's choice arrives with the user data.
    await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
    await expectColours([
      [
        "page background",
        page.locator("body"),
        "background-color",
        expectedColours("stahlblau", "light").bg,
      ],
    ]);
  });
});

test.describe("without the service worker", () => {
  // It would serve the bundle from its cache, past the block below (WebKit).
  test.use({ serviceWorkers: "block" });

  test("after the first visit the theme is applied before the app starts (no flash)", async ({
    page,
    setTheme,
  }) => {
    await setTheme({ template: "beere", mode: "dark" });
    // First visit on this device: the app reads the account and remembers the theme locally.
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-template", "beere");
    await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");

    // Next visit with the application bundle blocked: only index.html, CSS and theme-boot.js load.
    await page.route("**/assets/*.js", (route) => route.abort());
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-template", "beere");
    await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
    await expect(page.locator("#root")).toBeEmpty();
    await expectColours([
      [
        "page background",
        page.locator("body"),
        "background-color",
        expectedColours("beere", "dark").bg,
      ],
    ]);
  });
});

test("choosing mode and template applies at once and is stored in the account", async ({
  page,
  account,
  setTheme,
}, testInfo) => {
  // Start from the defaults; the fixture also restores them afterwards for the next test.
  await setTheme({});
  await page.goto("/settings");
  // In a wide window the first section opens by itself; on a phone the list comes first (V38).
  if (testInfo.project.name === "phone") {
    await page
      .getByRole("navigation", { name: "Bereiche" })
      .getByRole("link", { name: "Darstellung" })
      .click();
  }
  await expect(page).toHaveURL(/\/settings\/appearance$/);

  // The radio buttons are drawn: the real input lies invisible over its part or tile.
  await page.getByRole("group", { name: "Modus" }).getByRole("radio", { name: "Dunkel" }).check();
  await page
    .getByRole("group", { name: "Farbtemplate" })
    .getByRole("radio", { name: /Petrol/ })
    .check();
  const colours = expectedColours("petrol", "dark");
  await expectColours([["page background", page.locator("body"), "background-color", colours.bg]]);

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-template", "petrol");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
  await expect(page.getByRole("radio", { name: "Dunkel" })).toBeChecked();
  await expect(page.getByRole("radio", { name: /Petrol/ })).toBeChecked();

  // The choice lives in the account, not only in this browser.
  const me = (await (await account.api.get("/api/auth/me")).json()) as { theme: unknown };
  expect(me.theme).toEqual({ template: "petrol", mode: "dark", background: "waves", blur: "soft" });

  await page.getByRole("group", { name: "Modus" }).getByText("System", { exact: true }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-mode");
});

test("„Overdrive“ gives the cards an edge of glass in the dark, and only there (J7)", async ({
  page,
  setTheme,
}) => {
  const edge = async () => {
    const { id } = (await (
      await page.request.post("/api/projects", {
        headers: CSRF,
        data: { name: `Glas ${String(Date.now())}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    await page.request.post(`/api/projects/${id}/tasks`, {
      headers: CSRF,
      data: { title: "Kante aus Glas" },
    });
    await page.goto(`/projects/${id}`);
    const card = page.locator("[data-card]").first();
    await expect(card).toBeVisible();
    return card.evaluate((element) => {
      const style = getComputedStyle(element, "::after");
      return { image: style.backgroundImage, opacity: style.opacity };
    });
  };
  await setTheme({ template: "overdrive", mode: "dark" });
  const dark = await edge();
  expect(dark.image).toContain("linear-gradient");
  expect(dark.opacity).toBe("0.35");
  await setTheme({ template: "overdrive", mode: "light" });
  expect((await edge()).image).toBe("none");
  await setTheme({ template: "petrol", mode: "dark" });
  expect((await edge()).image).toBe("none");
});

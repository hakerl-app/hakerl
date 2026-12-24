import type { Locator } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { chooseView, openProjectMenu } from "../support/project-menu.js";

// U4 and U11 of findings: the view switch, the filter and the menu of the project
// stand in the header; below the board and the list stand only tasks.

const middle = async (locator: Locator) => {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return (box?.y ?? 0) + (box?.height ?? 0) / 2;
};

test("title, view switch, filter, project menu and search stand in one line at 1440 px (U11)", async ({
  browser,
  baseURL,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "the width of a desktop window");
  const created = await account.api.post("/api/projects", {
    data: { name: `Kopfzeile ${Date.now()}`, visibility: "PRIVATE" },
  });
  const { id } = (await created.json()) as { id: string };
  await account.api.post(`/api/projects/${id}/columns`, { data: { name: "In Arbeit" } });
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: account.storageState,
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(`/projects/${id}`);
  const header = page.getByRole("banner");
  const parts = [
    header.getByRole("heading", { level: 1 }),
    header.getByRole("radiogroup", { name: "Ansicht" }),
    header.getByRole("button", { name: "Filter", exact: true }),
    header.getByRole("button", { name: "Menü des Projekts", exact: true }),
    header.getByRole("button", { name: "Suchen", exact: true }),
  ];
  for (const part of parts) await expect(part).toBeVisible();
  // One line: the middles of all five lie at the same height.
  const heights = await Promise.all(parts.map(middle));
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(12);
  // In that order from left to right.
  const lefts = await Promise.all(parts.map(async (part) => (await part.boundingBox())?.x ?? 0));
  expect([...lefts].sort((a, b) => a - b)).toEqual(lefts);
  // The content has no line of its own for the switch.
  await expect(page.getByRole("main").getByRole("group", { name: "Ansicht" })).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("button", { name: "Filter" })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  await context.close();
});

test("board and list have the same menu, reachable by keyboard; nothing but tasks below (U4)", async ({
  page,
  account,
}, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Menü ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const { id } = (await created.json()) as { id: string };
  const done = (await (
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title: "Schon fertig" } })
  ).json()) as { id: string };
  await account.api.patch(`/api/tasks/${done.id}`, { data: { done: true } });
  await page.goto(`/projects/${id}`);
  const header = page.getByRole("banner");
  const entries = async () => {
    // By keyboard: Enter opens the menu, the arrow keys walk it, Escape closes it.
    await header.getByRole("button", { name: "Menü des Projekts", exact: true }).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const names = await menu.getByRole("menuitem").allInnerTexts();
    // Opened by keyboard, the first entry has the focus; the arrow goes on to the second.
    const all = menu.locator('[role^="menuitem"]');
    await expect(all.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(all.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(
      header.getByRole("button", { name: "Menü des Projekts", exact: true }),
    ).toBeFocused();
    // This entry is there as long as the account has a folder, e.g. from another test.
    return names.map((name) => name.trim()).filter((name) => name !== "In Ordner verschieben");
  };
  const expected = [
    "Neue Spalte",
    "Als Favorit anheften",
    "Übersicht",
    "Notizen",
    "Einstellungen",
    "Archiv",
    "Papierkorb",
    "Erledigte archivieren",
    // The print view of the project (B9).
    "Drucken",
    "Als CSV exportieren",
    "Als JSON exportieren",
    "Kopieren …",
    "Als Vorlage speichern",
    "Projekt archivieren",
  ];
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();
  expect(await entries()).toEqual(expected);
  await chooseView(page, "Liste");
  await expect(page.getByRole("heading", { level: 3, name: /^Offen/ })).toBeVisible();
  expect(await entries()).toEqual(expected);

  // Everything is reachable on a phone too, and nothing overflows.
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await expect(
    header.getByRole("button", { name: "Menü des Projekts", exact: true }),
  ).toBeInViewport();
  if (testInfo.project.name === "phone") {
    // One line in the header (V36): the looks and the filter stand in the row below (V68).
    for (const name of ["Ansicht: Liste", "Filter"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeInViewport();
    }
  } else {
    for (const name of ["Board", "Liste"]) {
      await expect(header.getByRole("radio", { name, exact: true })).toBeInViewport();
    }
    await expect(header.getByRole("button", { name: "Filter", exact: true })).toBeInViewport();
  }

  // Below the list stand only tasks: no details, no sharing, no links of the project.
  const main = page.getByRole("main");
  for (const name of ["Angaben", "Ordner", "Freigabe", "Projekt übergeben"]) {
    await expect(main.getByRole("region", { name, exact: true })).toHaveCount(0);
  }
  await expect(main.getByRole("link", { name: "Archiv", exact: true })).toHaveCount(0);

  // "Erledigte archivieren" works from the menu and says what it did.
  await (
    await openProjectMenu(page)
  )
    .getByRole("menuitem", { name: "Erledigte archivieren" })
    .click();
  await expect(page.getByText("1 Aufgabe liegt jetzt im Archiv.")).toBeVisible();
});

test("the inbox has the menu with its archive and its trash (U4)", async ({ page }) => {
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  const menu = await openProjectMenu(page, "Menü von „Meine Aufgaben“");
  await expect(menu.getByRole("menuitem", { name: "Archiv", exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Papierkorb" })).toBeVisible();
  // No settings, no copying, no archiving of the inbox itself.
  for (const name of ["Einstellungen", "Kopieren …", "Projekt archivieren"]) {
    await expect(menu.getByRole("menuitem", { name, exact: true })).toHaveCount(0);
  }
  await expectNoAccessibilityViolations(page);
  await menu.getByRole("menuitem", { name: "Papierkorb" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Papierkorb" })).toBeVisible();
});

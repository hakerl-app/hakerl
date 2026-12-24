import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Saved filters (B7) and favorites (G6) in the browser: a filter of a project is saved under
// a name and pinned, a project is pinned from its menu, a filter over all projects has a page
// of its own, and the page "Gespeicherte Filter" renames and deletes. On desktop and phone,
// light and dark: nothing beyond the edge, targets of 44 px and contrast (axe); light on
// desktop also the looks of the building blocks (V53). The account is shared by the tests of
// a worker, so every check goes by this test's own names.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a filter is saved, pinned, opened and deleted; a project is pinned (B7, G6, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const tag = `${scheme} ${testInfo.project.name} ${String(Date.now())}`;
    await page.emulateMedia({ colorScheme: scheme });
    const api = account.api;
    const name = `Filterprojekt ${tag}`;
    const { id } = (await (
      await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    // Titles of this run only: a filter over all projects finds the tasks of the other runs.
    const router = `Router tauschen ${tag}`;
    const invoice = `Rechnung schreiben ${tag}`;
    for (const [title, priority] of [
      [router, "HIGH"],
      [invoice, "LOW"],
    ] as const) {
      expect(
        (await api.post(`/api/projects/${id}/tasks`, { data: { title, priority } })).status(),
      ).toBe(201);
    }

    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    const nav = page.getByRole("navigation", { name: "Hauptmenü" });
    const openNav = async () => {
      if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
    };
    const closeNav = async () => {
      if (phone) await page.keyboard.press("Escape");
    };
    const projectMenu = () =>
      page.getByRole("banner").getByRole("button", { name: "Menü des Projekts" });

    // The filter of the project, saved under a name for this project and pinned.
    await page.goto(`/projects/${id}`);
    await expect(page.getByText(router)).toBeVisible();
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    const window = page.getByRole("dialog", { name: "Aufgaben filtern" });
    // Nothing is chosen yet: nothing to save, and "Alle entfernen" is switched off (V1).
    await expect(window.getByRole("button", { name: "Alle entfernen" })).toBeDisabled();
    await expect(window.getByRole("button", { name: "Filter speichern" })).toHaveCount(0);
    await check("Filter ohne Auswahl");
    await choose(window.getByRole("combobox", { name: "Priorität" }), "Hoch");
    await window.getByRole("button", { name: "Filter speichern" }).click();
    const dialog = page.getByRole("dialog", { name: "Filter speichern" });
    await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.type(`Dringend ${tag}`);
    await check("Filter speichern");
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);

    // In the sidebar under "Favoriten"; it opens the project with the filter.
    await openNav();
    const favorites = nav.getByRole("region", { name: "Favoriten" });
    await expect(favorites.getByRole("link", { name: `Dringend ${tag}` })).toBeVisible();
    await check("Seitenleiste mit Favoriten");
    await closeNav();

    // The project itself is pinned from its menu.
    await projectMenu().click();
    await page.getByRole("menuitem", { name: "Als Favorit anheften" }).click();
    await openNav();
    await expect(favorites.getByRole("link", { name, exact: true })).toBeVisible();
    await closeNav();

    // A filter over all projects has a page of its own with rows like "Geplant".
    const saved = (await (
      await api.post("/api/saved-filters", {
        data: {
          name: `Hoch überall ${tag}`,
          filter: { priority: "HIGH" },
          pinned: true,
        },
      })
    ).json()) as { id: string; name: string }[];
    const everywhere = saved.find((entry) => entry.name === `Hoch überall ${tag}`);
    await page.goto(`/filters/${everywhere?.id ?? ""}`);
    await expect(
      page.getByRole("heading", { level: 1, name: `Hoch überall ${tag}` }),
    ).toBeVisible();
    await expect(page.getByText(router)).toBeVisible();
    await expect(page.getByText(invoice)).toHaveCount(0);
    // What it filters stands below the title, in words.
    await expect(page.getByRole("paragraph").filter({ hasText: "Priorität: Hoch" })).toBeVisible();
    await check("Gespeicherter Filter über alle Projekte");

    // The page "Gespeicherte Filter": renaming in the row, deleting after a question.
    await page.goto("/filters");
    await expect(page.getByRole("main").getByText(`Hoch überall ${tag}`)).toBeVisible();
    await check("Gespeicherte Filter");
    await page.getByRole("button", { name: `Menü für Hoch überall ${tag}` }).click();
    await page.getByRole("menuitem", { name: "Löschen" }).click();
    const question = page.getByRole("alertdialog", { name: `„Hoch überall ${tag}“ löschen?` });
    await check("Gespeicherten Filter löschen");
    await question.getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByText(`Hoch überall ${tag}`)).toHaveCount(0);

    // Unpinned again: the project leaves the favorites.
    await page.goto(`/projects/${id}`);
    await projectMenu().click();
    await page.getByRole("menuitem", { name: "Von Favoriten lösen" }).click();
    await openNav();
    await expect(favorites.getByRole("link", { name, exact: true })).toHaveCount(0);

    if (measure) checkInventory(all);
  });
}

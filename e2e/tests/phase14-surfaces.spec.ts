import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { share, underWorker } from "../support/share.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The acceptance of phase 14 (V53, plan step 18). Most new surfaces are
// measured in their own files, on desktop and phone, light and dark: paste-lines (the
// question), column-limit (head of the column in three states, the field), project-color
// (the choice of colour, sidebar, overview, card, "Mein Tag"), cover (attachments, card),
// matrix and print (the print view on the screen). Here: "Neue Aufgabe" after a share with
// its description, and the section "Kurzbefehl fürs Handy".

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the surfaces of sharing from a phone fit and keep their looks (H3, ${scheme})`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    // "Neue Aufgabe" after a share, with three lines of description and „Angaben erkennen“.
    await underWorker(page, "/inbox");
    await share(page, {
      title: "Ein Artikel über Router",
      text: "Erste Zeile\nZweite Zeile\nDritte Zeile\nVierte Zeile",
      url: "https://example.com/router",
    });
    const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
    await expect(dialog.getByRole("group", { name: "Beschreibung" })).toBeVisible();
    await check("Neue Aufgabe nach dem Teilen");
    await dialog.getByRole("switch", { name: "Angaben erkennen" }).click();
    await check("Neue Aufgabe nach dem Teilen, Angaben erkennen");
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page).toHaveURL(/\/inbox$/);

    // Nothing to take over: the empty state.
    await page.goto("/share");
    await expect(page.getByRole("heading", { name: "Nichts zum Übernehmen" })).toBeVisible();
    await check("Nichts zum Übernehmen");

    // Einstellungen → Sicherheit, "Kurzbefehl fürs Handy".
    await page.goto("/settings/security");
    await expect(page.getByRole("region", { name: "Kurzbefehl fürs Handy" })).toBeVisible();
    await check("Kurzbefehl fürs Handy");

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/my-day");
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The acceptance of phase 12 for the quick entry (B4), whose chips stand in "Neue Aufgabe"
// and below the entry rows. The other new surfaces are measured in their own files:
// saved-filters, templates, selection, history and (Nachschärfen) ai-settings. On desktop
// and phone, light and dark: nothing beyond the edge, targets of 44 px and contrast (axe);
// light on desktop also the looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the quick entry of phase 12 fits, can be reached and keeps its looks (${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const name = `Schnell${scheme}${testInfo.project.name}${String(Date.now())}`;
    expect(
      (await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })).status(),
    ).toBe(201);
    const first = account.name.split(" ")[0] ?? account.name;

    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    // "Neue Aufgabe" with all five parts, and once without a title (the switched-off button).
    await page.goto("/planned");
    await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
    await page.keyboard.press("n");
    const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
    const field = dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" });
    await check("Neue Aufgabe ohne Titel");
    await field.fill(`morgen 9 Uhr Angebot schicken #${name} @${first} !hoch`);
    await expect(dialog.locator("[data-quick-part]")).toHaveCount(5);
    await check("Neue Aufgabe mit erkannten Teilen");
    await page.keyboard.press("Escape");

    // The entry row of the inbox, with a day and a priority.
    await page.goto("/inbox");
    const row = page.getByRole("textbox", { name: "Neue Aufgabe", exact: true });
    await row.fill("übermorgen Drucker prüfen !hoch");
    await expect(page.locator("[data-quick-part]")).toHaveCount(2);
    await check("Eingang mit erkannten Teilen");

    if (measure) checkInventory(all);
  });
}

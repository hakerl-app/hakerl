import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The acceptance of phase 13 (V53). The new surfaces are measured in their own files, on
// desktop and phone, light and dark: audit (Protokoll, letzte Anmeldungen), api-tokens,
// calendar-feed, webhooks, import, data-export, account-deletion and accessibility (every
// page). Here: what came with the findings of the accessibility check, the select of the AI
// below 360 px (W1) and the switch "Kürzel mit einer Taste" (W5), switched off.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the surfaces of the findings of phase 13 fit and keep their looks (${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    // The inventory knows the looks at desktop width; at 320 px the sizes of the phone hold.
    const check = async (where: string, inventory = true) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure && inventory) all.push(await collect(page, where));
    };

    // "Kürzel mit einer Taste", switched off: "N" opens nothing.
    await page.goto("/settings/work");
    const keys = page.getByRole("switch", { name: "Kürzel mit einer Taste" });
    await expect(keys).toBeChecked();
    await keys.click();
    await expect(keys).not.toBeChecked();
    await check("Arbeitsweise, Kürzel aus");
    await page.goto("/my-day");
    await expect(page.locator("header h1")).toBeVisible();
    await page.locator("body").press("n");
    await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toHaveCount(0);
    expect(
      (await account.api.patch("/api/profile", { data: { singleKeyShortcuts: true } })).ok(),
    ).toBe(true);

    // The AI below 360 px: the four parts as a select.
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const width = page.viewportSize()?.width ?? 1280;
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/settings/ai?tab=budget");
    const parts = page.getByRole("combobox", { name: "Unterseite" });
    await expect(parts).toBeVisible();
    await expect(parts).toHaveText(/Budget/);
    await expect(page.getByRole("radiogroup", { name: "Unterseite" })).toBeHidden();
    await check("KI bei 320 px", false);
    await page.setViewportSize({ width, height: 720 });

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

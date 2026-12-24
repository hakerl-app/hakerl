import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The deletion of an account (I6) in the browser: Einstellungen → Benutzer → menu of a blocked
// account → "Endgültig löschen", confirmed with the name. On desktop and phone, light and dark:
// nothing beyond the edge, targets of 44 px and contrast (axe); light on desktop also the looks
// of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`an admin deletes a blocked account for good (I6, ${scheme})`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    // A blocked account to delete.
    const tag = `${testInfo.project.name}-${scheme}-${Date.now()}`;
    const name = `Lea Löschbar ${tag}`;
    const created = await page.request.post("/api/users", {
      data: { email: `loeschbar-${tag}@hakerl.example`, name },
      headers: CSRF,
    });
    expect(created.status()).toBe(201);
    const { user } = (await created.json()) as { user: { id: string } };
    expect(
      (
        await page.request.patch(`/api/users/${user.id}`, {
          data: { disabled: true },
          headers: CSRF,
        })
      ).status(),
    ).toBe(200);

    await page.goto("/settings/users");
    await page.getByRole("button", { name: `Menü für ${name}` }).click();
    await page.getByRole("menuitem", { name: "Endgültig löschen" }).click();
    const dialog = page.getByRole("dialog", { name: `„${name}“ endgültig löschen?` });
    await expect(dialog).toBeVisible();
    await check("Dialog „Endgültig löschen“");

    const field = dialog.getByRole("textbox", { name: `Zum Bestätigen „${name}“ eingeben` });
    await dialog.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(field).toHaveAccessibleDescription("Bitte gib den Namen des Kontos ein.");
    await check("Dialog „Endgültig löschen“ ohne Namen");
    await field.fill(name);
    await dialog.getByRole("button", { name: "Endgültig löschen" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: `Menü für ${name}` })).toHaveCount(0);

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The audit log (I5) in the browser: Einstellungen → Protokoll for an admin, with a filter by
// kind, and "Letzte Anmeldungen" under Sicherheit for everybody. On desktop and phone, light
// and dark: nothing beyond the edge, targets of 44 px and contrast (axe); light on desktop also
// the looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the audit log shows sign-ins and changes, and everybody their own sign-ins (I5, ${scheme})`, async ({
    page,
    account,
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

    // Everybody: the own sign-ins under Sicherheit.
    await page.goto("/settings/security");
    const signIns = page.getByRole("list", { name: "Letzte Anmeldungen" });
    await expect(signIns.getByRole("listitem").first()).toContainText("Angemeldet");
    await check("Sicherheit mit letzten Anmeldungen");
    // A member has no Protokoll.
    await page.goto("/settings/audit");
    await expect(page.getByText("Diese Seite gibt es nicht.")).toBeVisible();

    // An admin: sign in, then the log with the sign-in of this test's account in it.
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    await page.goto("/settings/audit");
    await expect(page.getByRole("heading", { level: 2, name: "Protokoll" })).toBeVisible();
    const log = page.getByRole("list", { name: "Protokoll" });
    await expect(log.getByRole("listitem").first()).toBeVisible();
    await check("Protokoll");
    await choose(page.getByRole("combobox", { name: "Person" }), account.name);
    await expect(log.getByRole("listitem").filter({ hasText: "Angemeldet" }).first()).toContainText(
      account.name,
    );
    await choose(page.getByRole("combobox", { name: "Art" }), "Konto gelöscht");
    await expect(page.getByText("Keine Einträge.")).toBeVisible();
    await check("Protokoll ohne Einträge");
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

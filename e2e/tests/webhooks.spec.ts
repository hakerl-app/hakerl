import type { APIRequestContext, Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, AI_STAND_IN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Webhooks (F5) in the browser: the admin allows them under Einstellungen → System, a user
// makes one under Schnittstellen (its secret shown once), sends a test, sees the delivery,
// switches it off and deletes it. The API of the tests runs with DELIVERY_STUB=1: the stand-in
// checks the address like the real sender and sends nothing. On desktop and phone, light and dark: nothing
// beyond the edge, targets of 44 px and contrast (axe); light on desktop also the looks.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

async function allow(admin: APIRequestContext, enabled: boolean): Promise<void> {
  expect(
    (
      await admin.put("/api/system/webhooks", {
        data: { enabled, internalHosts: [] },
        headers: CSRF,
      })
    ).status(),
  ).toBe(200);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a webhook is made, tested, switched off and deleted (F5, ${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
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
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status()).toBe(
      200,
    );
    // Allowed and left allowed: the switch is one for the whole installation, and the runs on
    // desktop and phone go in parallel. Other tests do not depend on it (admin.spec.ts leaves
    // "Schnittstellen" out of its counts).
    await allow(admin, true);
    await admin.dispose();
    const address = `https://hooks.example.com/${testInfo.project.name}-${scheme}/abcd`;
    {
      // Start without webhooks of this account, also when an earlier run left one.
      const leftovers = (await (await account.api.get("/api/webhooks")).json()) as { id: string }[];
      for (const entry of leftovers) await account.api.delete(`/api/webhooks/${entry.id}`);

      await page.goto("/settings/interfaces");
      await expect(page.getByRole("heading", { level: 2, name: "Schnittstellen" })).toBeVisible();
      await expect(page.getByText("Noch keine Webhooks.")).toBeVisible();
      await check("Schnittstellen ohne Webhooks");

      await page.getByRole("button", { name: "Webhook anlegen" }).click();
      const form = page.getByRole("form", { name: "Webhook anlegen" });
      await expect(form.getByRole("textbox", { name: "Adresse" })).toBeFocused();
      await expect(form.getByRole("button", { name: "Anlegen" })).toBeDisabled();
      await check("Neuer Webhook");
      await form.getByRole("textbox", { name: "Adresse" }).fill(address);
      await form.getByText("Neuer Kommentar", { exact: true }).click();
      await form.getByLabel("Aktuelles Passwort").fill(account.password);
      await form.getByRole("button", { name: "Anlegen" }).click();

      const shown = page.getByRole("region", { name: /^Geheimnis für hooks\.example\.com/ });
      await expect(shown.getByRole("heading")).toBeFocused();
      await expect(shown.locator("code")).toHaveText(/^whsec_[A-Za-z0-9_-]{43}$/);
      await check("Geheimnis des Webhooks einmal sichtbar");
      await shown.getByRole("button", { name: "Fertig" }).click();
      await expect(page.locator("code")).toHaveCount(0);

      const row = page.getByRole("listitem").filter({ hasText: "hooks.example.com …abcd" });
      await expect(row).toContainText("Aktiv");
      await expect(row).toContainText("3 Ereignisse");
      await row.getByRole("button", { name: /^Test senden/ }).click();
      const deliveries = row.getByRole("list", { name: /^Zustellungen von/ });
      // The API of the tests sends nothing and counts the test as sent. A running system
      // (E2E_BASE_URL, as in the CI) really sends: the example host has no address, so the
      // test waits for its next try.
      await expect(deliveries.getByRole("listitem").first()).toContainText(
        AI_STAND_IN ? "Test · gesendet" : "Test · wartet",
        { timeout: 30_000 },
      );
      await check("Webhook mit Zustellungen");

      await row.getByRole("button", { name: /^Ausschalten/ }).click();
      await expect(row).toContainText("Aus");
      await row.getByRole("button", { name: /^Löschen/ }).click();
      await row.getByRole("button", { name: "Wirklich löschen" }).click();
      await expect(page.getByText("Noch keine Webhooks.")).toBeVisible();
    }

    if (measure) {
      // The switch of the admin, under System.
      expect(
        (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
      ).toBe(200);
      await page.goto("/settings/system");
      await expect(page.getByRole("switch", { name: "Webhooks erlauben" })).toBeVisible();
      await check("System mit Webhooks");
      checkInventory(all);
    }
  });
}

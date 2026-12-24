import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, AI_STAND_IN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The acceptance of phase 9 for the new surfaces: the notifications with every section (in
// the app, e-mail, Teams channel, push), the Teams channel of a project and Einstellungen →
// System. On desktop and phone, light and dark: nothing beyond the edge, targets of 44 px,
// contrast (axe) and states in words; light on desktop also the looks of the building blocks
// (V53), which are named after the tokens of the light mode.

const WEBHOOK =
  "https://prod-12.westeurope.logic.azure.com/workflows/abnahme/triggers/manual/paths/invoke?sig=wxyz";

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the surfaces of phase 9 fit, can be reached and keep their looks (${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(!AI_STAND_IN, "sets up e-mail and push of the installation of the tests");
    test.setTimeout(120_000);
    // The looks are named after the tokens of the light mode, as the measurement was made.
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });

    // The admin sets up the address of the app, a mail server and push.
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    expect(
      (
        await admin.put("/api/system/app", { data: { publicUrl: "https://hakerl.example.at" } })
      ).status(),
    ).toBe(200);
    expect(
      (
        await admin.put("/api/system/mail", {
          data: {
            host: "mail.example.at",
            port: 587,
            security: "STARTTLS",
            user: null,
            fromName: "Hakerl",
            fromAddress: "hakerl@example.at",
          },
        })
      ).status(),
    ).toBe(200);
    expect((await admin.put("/api/system/push", { data: { enabled: true } })).status()).toBe(200);
    await admin.dispose();

    // Erika owns a project with a Teams channel: the section "Teams-Kanal" is there for her.
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Abnahme ${scheme} ${String(Date.now())}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    expect(
      (await account.api.put(`/api/projects/${id}/teams`, { data: { url: WEBHOOK } })).status(),
    ).toBe(200);

    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    await page.goto("/settings/notifications");
    for (const name of ["In der App", "E-Mail", "Teams-Kanal", "Push"]) {
      await expect(page.getByRole("group", { name })).toBeVisible();
    }
    // The state of this device in words, not by colour alone.
    await expect(
      page.getByRole("group", { name: "Push" }).getByRole("status").first(),
    ).not.toBeEmpty();
    await check("/settings/notifications");

    await page.goto(`/projects/${id}/settings`);
    const teams = page.getByRole("region", { name: "Teams-Kanal" });
    await expect(teams.getByText(/endet auf …wxyz/)).toBeVisible();
    await check("/projects/…/settings, Teams-Kanal");

    // Einstellungen → System, as the admin.
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    await page.goto("/settings/system");
    await expect(page.getByRole("switch", { name: "Push-Nachrichten" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Kontakt für die Push-Dienste" })).toBeVisible();
    await check("/settings/system");

    if (measure) checkInventory(all);
  });
}

import type { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test";

import { allowClipboard } from "../support/clipboard.js";
import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, AI_STAND_IN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Tasks by e-mail (F6) in the browser. An admin sets up the mailbox for tasks under
// Einstellungen → System and tests the connection; the API of the tests fetches from a
// mailbox in memory (DELIVERY_STUB=1), which holds no mails. A person sees the own address
// under Einstellungen → Arbeitsweise, copies it and makes a new one. On desktop and phone,
// light and dark: nothing beyond the edge, targets of 44 px and contrast (axe); light on
// desktop also the looks of the building blocks (V53).

const MAILBOX = {
  enabled: true,
  address: "aufgaben@hakerl.example",
  host: "imap.hakerl.example",
  port: 993,
  security: "TLS",
  user: "aufgaben@hakerl.example",
  password: "e2e-postfach-passwort",
  folder: "INBOX",
  requireKey: true,
};

/**
 * Sets the mailbox up and switches the fetching on. Tests run side by side and share the
 * installation: every test sets the same values, and none removes the mailbox again.
 */
async function setUp(admin: APIRequestContext): Promise<void> {
  expect((await admin.put("/api/system/mail-inbox", { data: MAILBOX })).status()).toBe(200);
}

async function adminContext(browser: Browser, baseURL: string): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await context.request.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  return context;
}

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`an admin sets up the mailbox for tasks (F6, ${scheme})`, async ({
    browser,
    baseURL,
  }, testInfo) => {
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const all: Inventory[] = [];
    const admin = await adminContext(browser, baseURL ?? "");
    await setUp(admin.request);
    const page = await admin.newPage();
    await page.emulateMedia({ colorScheme: scheme });
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    await page.goto("/settings/system");
    const section = page.getByRole("region", { name: "Postfach für Aufgaben" });
    await expect(section.getByRole("switch", { name: "Mails abrufen" })).toBeChecked();
    await expect(
      section.getByRole("switch", { name: "Persönliche Adresse verlangen" }),
    ).toBeChecked();
    await expect(section.getByLabel("IMAP-Server")).toHaveValue(MAILBOX.host);
    await expect(section.getByRole("radio", { name: "TLS", exact: true })).toBeChecked();
    await expect(section.getByLabel("Passwort")).toHaveValue("");
    await expect(
      section.getByText("Gespeichert, endet auf …wort.", { exact: false }),
    ).toBeVisible();
    await expect(section.getByRole("group", { name: "Stand des Abrufs" })).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await check("Einstellungen → System, Postfach für Aufgaben");

    if (AI_STAND_IN) {
      // The mailbox in memory answers; it holds no mails.
      await section.getByRole("button", { name: "Verbindung prüfen" }).click();
      await expect(section.getByText("Verbunden. 0 Mails warten im Postfach.")).toBeVisible();
      await check("Postfach für Aufgaben, Verbindung geprüft");
    }

    // A new password replaces the stored one; the field is empty again afterwards.
    await section.getByLabel("Passwort").fill(MAILBOX.password);
    await section.getByRole("button", { name: "Speichern" }).click();
    await expect(section.getByText("Gespeichert", { exact: true })).toBeVisible();
    await expect(section.getByLabel("Passwort")).toHaveValue("");
    if (measure) checkInventory(all);
    await admin.close();
  });

  test(`a person sees, copies and renews the own address (F6, ${scheme})`, async ({
    browser,
    baseURL,
    page,
  }, testInfo) => {
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const all: Inventory[] = [];
    const admin = await adminContext(browser, baseURL ?? "");
    await setUp(admin.request);
    await admin.close();
    await page.emulateMedia({ colorScheme: scheme });
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    await page.goto("/settings/work");
    const section = page.getByRole("region", { name: "Aufgaben per E-Mail" });
    const shown = section.locator("code");
    await expect(shown).toHaveText(/^aufgaben\+[a-z0-9]{12}@hakerl\.example$/);
    const address = (await shown.textContent()) ?? "";
    await section.scrollIntoViewIfNeeded();
    await check("Einstellungen → Arbeitsweise, Aufgaben per E-Mail");

    await allowClipboard(page);
    await section
      .getByRole("button", { name: "Kopieren: Adresse für Aufgaben per E-Mail" })
      .click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);

    // A new address ends the old one; it asks twice and then shows the new one.
    await section.getByRole("button", { name: "Neue Adresse" }).click();
    await section.getByRole("button", { name: "Wirklich neue Adresse" }).click();
    await expect(shown).not.toHaveText(address);
    await expect(shown).toHaveText(/^aufgaben\+[a-z0-9]{12}@hakerl\.example$/);
    await expect(shown).toBeFocused();
    await check("Aufgaben per E-Mail, neue Adresse");
    if (phone) {
      // The address breaks into lines at the narrowest width, nothing goes beyond the edge.
      await page.setViewportSize({ width: 320, height: 700 });
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    }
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

import type { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, AI_STAND_IN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Signing in with a Microsoft account (F2) in the browser. The API of the tests talks to a
// stand-in for Microsoft (scripts/fake-microsoft.mjs) that asks for the address of the
// account. An admin sets the sign-in up; a person signs in with Microsoft, sees the connection
// and undoes it; an address without an account is turned away; an admin undoes a connection.
// On desktop and phone, light and dark: nothing beyond the edge, targets of 44 px and contrast
// (axe); light on desktop also the looks of the building blocks (V53).

const TENANT = "8f3a2b1c-0d4e-4f5a-9b6c-7d8e9f0a1b2c";
const CLIENT = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";
const SECRET = "e2e-clientschluessel";
// The address the other tests give the app, too: Microsoft sends the browser back below it.
const PUBLIC_URL = "https://hakerl.example.at";
const CALLBACK = `${PUBLIC_URL}/api/auth/microsoft/callback`;

/**
 * Switches the sign-in with Microsoft on. Tests run side by side and share the installation:
 * every test sets the same values, and none switches it off again.
 */
async function switchOn(admin: APIRequestContext): Promise<void> {
  expect((await admin.put("/api/system/app", { data: { publicUrl: PUBLIC_URL } })).status()).toBe(
    200,
  );
  const body = { enabled: true, tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET };
  expect((await admin.put("/api/system/microsoft", { data: body })).status()).toBe(200);
}

/** No session of the account of the worker, which every context of a test starts with. */
const SIGNED_OUT = { cookies: [], origins: [] };

async function adminContext(browser: Browser, baseURL: string): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: CSRF,
    storageState: SIGNED_OUT,
  });
  expect((await context.request.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  return context;
}

/**
 * A browser without a session. The stand-in for Microsoft sends it back to the web app of the
 * tests, not to the address of the app, which has no server here.
 */
async function visitor(browser: Browser, baseURL: string): Promise<Page> {
  // The other options of the project (phone or desktop) come along.
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: CSRF,
    storageState: SIGNED_OUT,
  });
  return context.newPage();
}

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

/** "Mit Microsoft anmelden", and the page of the stand-in with the address. */
async function signInWithMicrosoft(page: Page, email: string): Promise<void> {
  await page.getByRole("link", { name: "Mit Microsoft anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Microsoft-Konto (Test)" })).toBeVisible();
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByRole("button", { name: "Weiter" }).click();
}

for (const scheme of ["light", "dark"] as const) {
  test(`an admin sets up the sign-in with Microsoft (F2, ${scheme})`, async ({
    browser,
    baseURL,
  }, testInfo) => {
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const all: Inventory[] = [];
    const admin = await adminContext(browser, baseURL ?? "");
    await switchOn(admin.request);
    const page = await admin.newPage();
    await page.emulateMedia({ colorScheme: scheme });

    await page.goto("/settings/system");
    const section = page.getByRole("region", { name: "Anmeldung mit Microsoft" });
    await expect(section.getByRole("switch", { name: "Anmeldung mit Microsoft" })).toBeChecked();
    await expect(section.getByText(CALLBACK)).toBeVisible();
    await expect(section.getByRole("button", { name: "Kopieren: Umleitungs-URI" })).toBeVisible();
    await expect(section.getByLabel("Verzeichnis-ID (Mandant)")).toHaveValue(TENANT);
    await expect(section.getByLabel("Clientschlüssel")).toHaveValue("");
    await expect(
      section.getByText("Gespeichert, endet auf …ssel.", { exact: false }),
    ).toBeVisible();
    // The stored settings are tried without anybody signing in (I12).
    await section.getByRole("button", { name: "Verbindung prüfen" }).click();
    await expect(section.getByText(/^Verzeichnis, App und Clientschlüssel passen/)).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await settle(page);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    if (measure) all.push(await collect(page, "Einstellungen → System, Microsoft"));

    // A new secret replaces the stored one; the field is empty again afterwards.
    await section.getByLabel("Clientschlüssel").fill(SECRET);
    await section.getByRole("button", { name: "Speichern" }).click();
    await expect(section.getByText("Gespeichert", { exact: true })).toBeVisible();
    await expect(section.getByLabel("Clientschlüssel")).toHaveValue("");
    if (measure) checkInventory(all);
    await admin.close();
  });

  test(`signs in with Microsoft, sees the connection and undoes it (F2, ${scheme})`, async ({
    browser,
    baseURL,
  }, testInfo) => {
    test.skip(!AI_STAND_IN, "needs the stand-in for Microsoft of the API of the tests");
    test.setTimeout(120_000);
    const base = baseURL ?? "";
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const all: Inventory[] = [];
    const admin = await adminContext(browser, base);
    await switchOn(admin.request);
    const stamp = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    const email = `ms-${stamp}@hakerl.example`;
    const name = `Mira Microsoft ${stamp}`;
    expect((await admin.request.post("/api/users", { data: { email, name } })).status()).toBe(201);

    const page = await visitor(browser, base);
    await page.emulateMedia({ colorScheme: scheme });
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    // An address without an account in Hakerl is turned away, with the reason.
    await page.goto("/login");
    await expect(page.getByRole("link", { name: "Mit Microsoft anmelden" })).toBeVisible();
    await check("Anmelden mit Microsoft");
    await signInWithMicrosoft(page, `niemand-${stamp}@hakerl.example`);
    await expect(page.getByRole("alert")).toContainText(
      "Zu diesem Microsoft-Konto gibt es kein Konto in Hakerl.",
    );
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await check("Anmelden: kein Konto");

    // The account of the address: in at once. Its temporary password is not needed.
    await signInWithMicrosoft(page, email);
    await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();

    await page.goto("/settings/security");
    const section = page.getByRole("region", { name: "Microsoft-Konto" });
    await expect(section.getByText(`Verbunden mit ${email}`)).toBeVisible();
    await expect(page.getByText("Angemeldet mit Microsoft").first()).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await check("Einstellungen → Sicherheit, Microsoft-Konto");
    await section.getByRole("button", { name: "Trennen" }).click();
    await section.getByRole("button", { name: "Wirklich trennen" }).click();
    await expect(section.getByText("Nicht verbunden")).toBeFocused();
    await check("Microsoft-Konto getrennt");

    // The next sign-in connects again; an admin can undo that, too.
    await page.context().clearCookies();
    await page.goto("/login");
    await signInWithMicrosoft(page, email);
    await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
    const adminPage = await admin.newPage();
    await adminPage.emulateMedia({ colorScheme: scheme });
    if (measure) {
      // With "Speichern" switched off while nothing is changed: the one look of such buttons.
      await adminPage.goto("/settings/system");
      await expect(
        adminPage.getByRole("region", { name: "Anmeldung mit Microsoft" }),
      ).toBeVisible();
      await settle(adminPage);
      all.push(await collect(adminPage, "Einstellungen → System"));
    }
    await adminPage.goto("/settings/users");
    const row = adminPage.getByRole("listitem").filter({ hasText: name });
    await expect(row.getByText("Microsoft", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: `Menü für ${name}` }).click();
    await adminPage.getByRole("menuitem", { name: "Microsoft-Verbindung lösen" }).click();
    const question = adminPage.getByRole("alertdialog", {
      name: `Microsoft-Verbindung von ${name} lösen?`,
    });
    await question.getByRole("button", { name: "Verbindung lösen" }).click();
    await expect(row.getByText("Microsoft", { exact: true })).toHaveCount(0);

    if (measure) checkInventory(all);
    await page.context().close();
    await admin.close();
  });
}

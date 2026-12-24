import type { BrowserContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, SEED_PASSWORD, test } from "../support/fixtures.js";

// Signing in with a passkey (I13). Passkeys need an address with https, which the servers of
// the tests have not: here the browser opens the address of the app, and the test hands every
// request on to the servers. The device is the virtual one of Chromium; other engines have none.

// The address the other tests give the app, too.
const APP = "https://hakerl.example.at";

/** Every request to the address of the app goes to the servers of the tests. */
async function handOn(context: BrowserContext, baseURL: string | undefined) {
  await context.route(`${APP}/**`, async (route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    // The server compares the origin with the host it was asked for.
    delete headers["origin"];
    delete headers["host"];
    const { pathname, search } = new URL(request.url());
    const response = await route.fetch({
      url: `${baseURL ?? ""}${pathname}${search}`,
      headers,
      maxRedirects: 0,
    });
    await route.fulfill({ response });
  });
}

test("a passkey is made, signs in without password, and is deleted (I13)", async ({
  browser,
  browserName,
  playwright,
  baseURL,
}, testInfo) => {
  test.skip(browserName !== "chromium", "needs the virtual device of Chromium");
  const admin = await playwright.request.newContext({
    baseURL: baseURL ?? "",
    extraHTTPHeaders: CSRF,
  });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  expect((await admin.put("/api/system/app", { data: { publicUrl: APP } })).status()).toBe(200);
  const email = `passkey-${String(Date.now())}-${String(Math.random()).slice(2, 8)}@hakerl.example`;
  const created = await admin.post("/api/users", { data: { email, name: "Pia Schlüssel" } });
  const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
  await admin.dispose();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await handOn(context, baseURL);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  // With the password first, which has to be changed.
  const withPassword = async (password: string) => {
    await page.getByLabel("E-Mail-Adresse").fill(email);
    await page.getByLabel("Passwort", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  };
  await page.goto(`${APP}/login`);
  // The button says what the device calls it: in the tests Android or Windows.
  const way = testInfo.project.name === "phone" ? "Fingerabdruck oder Gesicht" : "Windows Hello";
  const signIn = `Mit ${way} anmelden`;
  const setUp = `${way} einrichten`;
  await expect(page.getByRole("button", { name: signIn })).toBeVisible();
  await withPassword(temporaryPassword);
  await page.getByLabel("Neues Passwort", { exact: true }).fill(SEED_PASSWORD);
  await page.getByLabel(/wiederholen/i).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Passwort speichern" }).click();

  // Right after the sign-in Hakerl offers it once. "Nicht jetzt" leaves it to the settings.
  const offer = page.getByRole("dialog", { name: /^Nächstes Mal mit .+ anmelden\?$/ });
  await expect(offer).toBeVisible();
  expect(await tooSmallTargets(page)).toEqual([]);
  await expectNoAccessibilityViolations(page);
  await offer.getByRole("button", { name: "Nicht jetzt" }).click();
  await expect(offer).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();

  // "Sicherheit": a passkey after the password.
  await page.goto(`${APP}/settings/security`);
  await page.getByRole("button", { name: setUp }).click();
  const dialog = page.getByRole("dialog", { name: setUp });
  await dialog.getByLabel("Name").fill("Prüfgerät");
  await dialog.getByLabel("Dein Passwort").fill(SEED_PASSWORD);
  await dialog.getByRole("button", { name: "Weiter" }).click();
  await expect(dialog).toHaveCount(0);
  const row = page.getByRole("listitem").filter({ hasText: "Prüfgerät" });
  await expect(row).toContainText("Noch nie benutzt");
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await expectNoAccessibilityViolations(page);

  // Signed out, and in again with one click: no address, no password, no code.
  const session = (await context.cookies(APP)).filter(({ name }) => name !== "hakerl_session");
  await context.clearCookies();
  await context.addCookies(session);
  await page.goto(`${APP}/planned`);
  await page.getByRole("button", { name: signIn }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
  await page.goto(`${APP}/settings/security`);
  await expect(row).toContainText("Zuletzt benutzt am");
  await expect(page.getByText("Angemeldet mit Passkey").first()).toBeVisible();

  // Deleted: the device still has it, but it opens nothing.
  await row.getByRole("button", { name: "Löschen: Prüfgerät" }).click();
  const confirm = page.getByRole("dialog", { name: "Passkey „Prüfgerät“ löschen?" });
  await confirm.getByLabel("Dein Passwort").fill(SEED_PASSWORD);
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(row).toHaveCount(0);
  await context.clearCookies();
  await page.goto(`${APP}/login`);
  await page.getByRole("button", { name: signIn }).click();
  await expect(page.getByText("Dieser Passkey gilt hier nicht.", { exact: false })).toBeVisible();

  // Signed in with the password again: whom this browser has asked once is not asked anew.
  await withPassword(SEED_PASSWORD);
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  await expect(offer).toHaveCount(0);

  // Forgotten what it asked, as a new device: one tap on the offer makes the passkey, without
  // the password again, and the login page has this way first from now on.
  await context.clearCookies();
  await page.goto(`${APP}/login`);
  await page.evaluate(() => {
    localStorage.clear();
  });
  await withPassword(SEED_PASSWORD);
  await offer.getByRole("button", { name: /einrichten$/ }).click();
  await expect(offer).toHaveCount(0);
  await context.clearCookies();
  await page.goto(`${APP}/login`);
  const first = page.getByRole("main").getByRole("button").first();
  await expect(first).toHaveAccessibleName(signIn);
  expect(await tooSmallTargets(page)).toEqual([]);
  await expectNoAccessibilityViolations(page);
  await first.click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  // What the page still asks for is of no matter now.
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

test("where only the address of the app is missing, an admin enters it with one tap (I13)", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await handOn(context, baseURL);
  // The address counts for all tests: only this page is told that there is none.
  let origin: string | null = null;
  let entered: unknown;
  await context.route("**/api/auth/passkeys", (route) =>
    route.fulfill({ json: { passkeys: [], origin } }),
  );
  await context.route("**/api/system/app", async (route) => {
    entered = route.request().postDataJSON();
    origin = APP;
    await route.fulfill({ json: {} });
  });
  const page = await context.newPage();
  await page.goto(`${APP}/login`);
  await page.getByLabel("E-Mail-Adresse").fill(ADMIN.email);
  await page.getByLabel("Passwort", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  await page.goto(`${APP}/settings/security`);
  const enter = page.getByRole("button", { name: "Diese Adresse eintragen" });
  await expect(enter).toBeVisible();
  expect(await tooSmallTargets(page)).toEqual([]);
  await enter.click();
  // The way to a passkey is open at once, without a new page.
  await expect(
    page.getByRole("button", { name: /(Windows Hello|Fingerabdruck oder Gesicht) einrichten$/ }),
  ).toBeVisible();
  await expect(enter).toHaveCount(0);
  expect(entered).toEqual({ publicUrl: APP });
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

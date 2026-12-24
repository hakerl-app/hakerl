import AxeBuilder from "@axe-core/playwright";

import { ADMIN, CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { expectNoAccessibilityViolations, HAS_AXE, tooSmallTargets } from "../support/checks.js";

// These tests start signed out.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("sign-in (I2)", () => {
  test("signed-out visitors land on the sign-in page and return to their page afterwards", async ({
    page,
    context,
  }) => {
    await page.goto("/planned");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Hauptmenü" })).toHaveCount(0);

    await page.getByLabel("E-Mail-Adresse").fill(MEMBER.email);
    await page.getByLabel("Passwort").fill(MEMBER.password);
    await page.getByRole("button", { name: "Anmelden" }).click();

    await expect(page).toHaveURL(/\/planned$/);
    await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();

    // The session cookie is not readable by scripts and not sent with cross-site requests.
    const cookie = (await context.cookies()).find((entry) => entry.name === "hakerl_session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
    expect(await page.evaluate(() => document.cookie)).not.toContain("hakerl_session");
  });

  test("a wrong password is explained without revealing which part was wrong", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-Mail-Adresse").fill(MEMBER.email);
    await page.getByLabel("Passwort").fill("ganz-falsches-passwort");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("alert")).toHaveText("E-Mail-Adresse oder Passwort ist falsch.");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("signing out ends the session", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-Mail-Adresse").fill(MEMBER.email);
    await page.getByLabel("Passwort").fill(MEMBER.password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();

    // On phones the menu of the user sits in the navigation drawer.
    const menuButton = page.getByRole("button", { name: "Menü öffnen" });
    if (await menuButton.isVisible()) await menuButton.click();
    const nav = page.getByRole("navigation", { name: "Hauptmenü" });
    // The name opens the menu of the user (V57); "Abmelden" is its last entry.
    const name = nav.getByRole("button", { name: `Menü von ${MEMBER.name}` });
    await expect(name).toBeVisible();
    await name.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem").last()).toHaveText("Abmelden");
    // "Übergabe" stands there too while the AI is on, which other tests switch meanwhile.
    expect(
      (await menu.getByRole("menuitem").allTextContents()).filter((entry) => entry !== "Übergabe"),
    ).toEqual(["Profil", "Einstellungen", "Abmelden"]);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    // Escape gives the keyboard back to the name.
    await page.keyboard.press("Escape");
    await expect(name).toBeFocused();
    await name.click();
    await menu.getByRole("menuitem", { name: "Abmelden" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await page.goto("/my-day");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("the sign-in page is accessible in both modes", async ({ page }) => {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/login");
      await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
      if (!HAS_AXE) continue;
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
    }
  });
});

test.describe("temporary password (SPEC 4.8)", () => {
  test("a new user must replace the temporary password before using the app", async ({
    page,
    playwright,
    baseURL,
  }, testInfo) => {
    // The admin creates the account and hands over the temporary password.
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const email = `neu-${testInfo.project.name}-${Date.now()}@hakerl.example`;
    const created = await admin.post("/api/users", { data: { email, name: "Nora Neu" } });
    const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
    await admin.dispose();

    await page.goto("/settings/appearance");
    await page.getByLabel("E-Mail-Adresse").fill(email);
    await page.getByLabel("Passwort").fill(temporaryPassword);
    await page.getByRole("button", { name: "Anmelden" }).click();

    // Whatever page was requested: first the password.
    await expect(page.getByRole("heading", { level: 1, name: "Passwort ändern" })).toBeVisible();
    // Right after the sign-in the page does not ask for the temporary password again (V14).
    // It keeps it in memory only: nothing of it is in the storage of the browser.
    await expect(page.getByLabel("Neues Passwort", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Vorläufiges Passwort")).toHaveCount(0);
    const kept = () =>
      page.evaluate(() =>
        JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
      );
    expect(await kept()).not.toContain(temporaryPassword);
    // Another address is a new load of the page: the password is forgotten, the field is there.
    await page.goto("/my-day");
    await expect(page.getByRole("heading", { level: 1, name: "Passwort ändern" })).toBeVisible();

    await page.getByLabel("Vorläufiges Passwort").fill(temporaryPassword);
    await page.getByLabel("Neues Passwort", { exact: true }).fill("zu-kurz");
    await page.getByLabel("Neues Passwort wiederholen").fill("zu-kurz");
    await page.getByRole("button", { name: "Passwort speichern" }).click();
    await expect(page.getByText("Das Passwort braucht mindestens 12 Zeichen.")).toBeVisible();

    await page.getByLabel("Neues Passwort", { exact: true }).fill("noras-eigenes-passwort");
    await page.getByLabel("Neues Passwort wiederholen").fill("noras-eigenes-passwort");
    await page.getByRole("button", { name: "Passwort speichern" }).click();

    await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  });
});

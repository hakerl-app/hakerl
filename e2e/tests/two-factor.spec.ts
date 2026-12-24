import { readFile } from "node:fs/promises";

import { textsOf } from "../support/texts.js";
import { allowClipboard } from "../support/clipboard.js";
import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { totp } from "../support/totp.js";

// Two-factor sign-in (I4) as a person does it: set it up in the settings with an
// authenticator app, then sign in with password and code, and once with a recovery code.
// The rules are tested in apps/api/test/two-factor.http.spec.ts.

// A fresh visitor: the test signs in through the interface with an account of its own.
test.use({ storageState: { cookies: [], origins: [] } });

test("sets up a second factor and signs in with code and recovery code (I4)", async ({
  page,
  playwright,
  baseURL,
}, testInfo) => {
  const admin = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const email = `zweifaktor-${testInfo.project.name}-${Date.now()}@example.com`;
  const created = await admin.post("/api/users", {
    data: { email, name: `Zoe Faktor ${testInfo.project.name}`, role: "MEMBER" },
  });
  expect(created.status()).toBe(201);
  const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
  await admin.dispose();
  const password = "ein-eigenes-langes-passwort";
  const signOut = async () => {
    // Away from the app first: otherwise the open page notices the sign-out itself and sends
    // the next sign-in back to where it was, a race with the page of the sign-in below.
    await page.goto("about:blank");
    expect((await page.request.post("/api/auth/logout", { headers: CSRF })).status()).toBe(204);
    await page.goto("/login");
  };
  const enterPassword = async () => {
    await page.getByLabel("E-Mail-Adresse").fill(email);
    await page.getByLabel("Passwort", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
  };

  // The first sign-in, with the temporary password that has to be replaced.
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(temporaryPassword);
  await page.getByRole("button", { name: "Anmelden" }).click();
  // The temporary password is not asked for a second time (V14): two fields, not three.
  await page.getByLabel("Neues Passwort", { exact: true }).fill(password);
  await expect(page.getByLabel("Vorläufiges Passwort")).toHaveCount(0);
  await page.getByLabel("Neues Passwort wiederholen").fill(password);
  await page.getByRole("button", { name: "Passwort speichern" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();

  // Setting up in the settings: the secret as a picture and as text, then the first code.
  await page.goto("/settings/security");
  const section = page.getByRole("region", { name: "Zwei-Faktor-Anmeldung" });
  await expect(section.getByText("Aus", { exact: true })).toBeVisible();
  await section.getByRole("button", { name: "Einrichten" }).click();
  await expect(section.getByRole("img", { name: /QR-Code/ })).toBeVisible();
  const secret = ((await section.locator("code").textContent()) ?? "").replaceAll(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  // "Kopieren" puts the secret into the clipboard, and says so for a moment (V15).
  await allowClipboard(page);
  const copySecret = section.getByRole("button", { name: /: Geheimnis$/ });
  await expect(copySecret).toHaveAccessibleName("Kopieren: Geheimnis");
  await copySecret.click();
  await expect(copySecret).toHaveAccessibleName("Kopiert: Geheimnis");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await section.getByLabel("Code", { exact: true }).fill(totp(secret));
  await section.getByRole("button", { name: "Einschalten" }).click();

  // The recovery codes, once.
  await expect(
    section.getByRole("heading", { name: "Deine Wiederherstellungscodes" }),
  ).toBeFocused();
  const codes = await textsOf(section.getByRole("listitem"));
  expect(codes).toHaveLength(10);
  // The codes can be copied too, one per line (V15).
  const copyCodes = section.getByRole("button", { name: /: Codes$/ });
  await copyCodes.click();
  await expect(copyCodes).toHaveAccessibleName("Kopiert: Codes");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(codes.join("\n"));
  // It is on from the first right code: the status says only that, also while the codes show (V16).
  await expect(section.getByText("An", { exact: true })).toBeVisible();
  await expect(section.getByText("Aus", { exact: true })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  // And saved as a file, which names neither the account nor the address of Hakerl.
  const download = page.waitForEvent("download");
  await section.getByRole("button", { name: "Herunterladen" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("hakerl-wiederherstellungscodes.txt");
  const saved = await readFile(await file.path(), "utf8");
  for (const code of codes) expect(saved).toContain(`\n${code}\n`);
  expect(saved).not.toContain(email);
  await section.getByRole("button", { name: "Ich habe die Codes gesichert" }).click();
  await expect(section.getByText("An", { exact: true })).toBeVisible();
  await expect(section.getByText("Du hast noch 10 Wiederherstellungscodes.")).toBeVisible();

  // From now on the password alone opens nothing: the code is asked for.
  await signOut();
  await enterPassword();
  await expect(page.getByRole("heading", { level: 1, name: "Zweiter Schritt" })).toBeVisible();
  await expect(page.getByLabel("Code", { exact: true })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  // The app stays closed without the code: its pages lead back to the sign-in.
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  // A wrong code says so and leaves the way open.
  await page
    .getByLabel("Code", { exact: true })
    .fill("000000" === totp(secret, 1) ? "111111" : "000000");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("alert")).toContainText("Der Code stimmt nicht.");
  // The code of the next half minute: a fresh one, whatever was used a moment ago.
  await page.getByLabel("Code", { exact: true }).fill(totp(secret, 1));
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();

  // Without the phone: a recovery code, which is used up by it.
  await signOut();
  await enterPassword();
  await page.getByLabel("Code", { exact: true }).fill(codes[0] ?? "");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  await page.goto("/settings/security");
  await expect(section.getByText("Du hast noch 9 Wiederherstellungscodes.")).toBeVisible();
});

test.describe("without a service worker", () => {
  // In WebKit the service worker would fetch past the answer this test gives in place of the server.
  test.use({ serviceWorkers: "block" });

  test("the page to set up a mandatory second factor, at the first sign-in (I4)", async ({
    page,
    playwright,
    baseURL,
  }, testInfo) => {
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const email = `pflicht-${testInfo.project.name}-${Date.now()}@example.com`;
    const created = await admin.post("/api/users", { data: { email, name: "Petra Pflicht" } });
    const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
    await admin.dispose();

    // Only this page hears that the second factor is mandatory: the switch counts for everybody,
    // and the other tests sign in at the same time.
    let enabled = false;
    await page.route("**/api/auth/two-factor", (route) =>
      route.fulfill({ json: { enabled, required: true, available: true, recoveryCodesLeft: 10 } }),
    );
    await page.goto("/login");
    await page.getByLabel("E-Mail-Adresse").fill(email);
    await page.getByLabel("Passwort", { exact: true }).fill(temporaryPassword);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await page.getByLabel("Neues Passwort", { exact: true }).fill("ein-eigenes-langes-passwort");
    await page.getByLabel("Neues Passwort wiederholen").fill("ein-eigenes-langes-passwort");
    await page.getByRole("button", { name: "Passwort speichern" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Zwei-Faktor-Anmeldung einrichten" }),
    ).toBeVisible();
    const picture = page.getByRole("img", { name: /QR-Code/ });
    await expect(picture).toBeVisible();

    const phone = testInfo.project.name === "phone";
    const size = page.viewportSize();
    const fits = async () => {
      for (const width of phone ? [430, 390, 360] : [1280]) {
        await page.setViewportSize({ width, height: size?.height ?? 844 });
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
        expect(await tooSmallTargets(page)).toEqual([]);
        await expectNoAccessibilityViolations(page);
      }
      if (size) await page.setViewportSize(size);
    };
    await fits();
    // The picture stands in the middle of the card.
    const card = await page.getByRole("main").locator("form").boundingBox();
    const code = await picture.boundingBox();
    expect((code?.x ?? 0) + (code?.width ?? 0) / 2).toBeCloseTo(
      (card?.x ?? 0) + (card?.width ?? 0) / 2,
      0,
    );
    // A phone cannot scan its own display: there a tap opens the authenticator app.
    const open = page.getByRole("link", { name: "In der App öffnen" });
    if (phone) await expect(open).toHaveAttribute("href", /^otpauth:\/\/totp\/Hakerl:/);
    else await expect(open).toHaveCount(0);

    // Back from the app the browser may load the page anew: the secret is still the same.
    const secret = await page.locator("code").textContent();
    await page.reload();
    await expect(page.locator("code")).toHaveText(secret ?? "");
    await page.getByLabel("Code", { exact: true }).fill(totp((secret ?? "").replaceAll(/\s/g, "")));
    await page.getByRole("button", { name: "Einschalten" }).click();
    await expect(
      page.getByRole("heading", { name: "Deine Wiederherstellungscodes" }),
    ).toBeFocused();
    await fits();
    enabled = true;
    await page.getByRole("button", { name: "Ich habe die Codes gesichert" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  });
});

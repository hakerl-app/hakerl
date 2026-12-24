import { allowClipboard } from "../support/clipboard.js";
import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";

// Acceptance of Phase 1 (plan): an admin creates users, teams and customers and blocks
// an account; a member sees no admin areas and the API refuses them on direct calls as well.

test.describe("administration (I1, D1, C16, J5)", () => {
  // Starts signed out and signs in as the seeded admin through the interface.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("an admin creates a user, a team and a customer and blocks the account", async ({
    page,
    playwright,
    baseURL,
  }, testInfo) => {
    test.slow(); // a long walk through all sections; WebKit takes over 20 s alone
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const email = `verwaltet-${tag}@hakerl.example`;
    const person = `Vera Verwaltet ${tag}`;

    await page.goto("/settings/users");
    await page.getByLabel("E-Mail-Adresse").fill(ADMIN.email);
    await page.getByLabel("Passwort").fill(ADMIN.password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Einstellungen" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Benutzer" })).toBeVisible();
    // The sections of the settings; the main menu may hold links with similar names. On a
    // phone they are a list of their own (V38): the way back leads there, a tap opens a section.
    const phone = testInfo.project.name === "phone";
    const sections = page.getByRole("navigation", { name: "Bereiche" });
    const toList = async () => {
      if (!phone) return;
      await page
        .getByRole("main")
        .getByRole("link", { name: "Einstellungen", exact: true })
        .click();
    };
    const openSection = async (name: string) => {
      await toList();
      await sections.getByRole("link", { name, exact: true }).click();
    };
    await toList();
    // "Schnittstellen" shows while webhooks are allowed: a switch that webhooks.spec.ts turns on
    // for a moment, in parallel to this test.
    await expect(sections.getByRole("link").filter({ hasNotText: "Schnittstellen" })).toHaveText([
      "Darstellung",
      "Arbeitsweise",
      "Vorlagen",
      "Profil",
      "Benachrichtigungen",
      "Sicherheit",
      "Export",
      "Benutzer",
      "Anmeldung",
      "Teams",
      "Kunden",
      "Labels",
      "KI",
      "Projekte",
      "System",
      "Protokoll",
    ]);
    if (phone) await sections.getByRole("link", { name: "Benutzer", exact: true }).click();
    // The list comes first (V12): no form is open, and the page shows users only (V26).
    const list = page.getByRole("list", { name: "Benutzer" });
    await expect(list.getByRole("listitem").first()).toBeVisible();
    await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("switch")).toHaveCount(0);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);

    // User: created in a dialog, with a temporary password that is shown once.
    const create = page.getByRole("button", { name: "Benutzer anlegen" });
    await create.click();
    const dialog = page.getByRole("dialog", { name: "Benutzer anlegen" });
    await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await dialog.getByLabel("Name", { exact: true }).fill(person);
    await dialog.getByLabel("E-Mail-Adresse").fill(email);
    await dialog.getByRole("button", { name: "Benutzer anlegen" }).click();
    const handover = page.getByRole("dialog", { name: `Vorläufiges Passwort für ${person}` });
    await expect(handover).toBeVisible();
    await expect(dialog).toHaveCount(0);
    const temporaryPassword = (await handover.locator("code").textContent()) ?? "";
    expect(temporaryPassword).toMatch(/^[A-HJ-NP-Za-km-z2-9]{20}$/);
    // "Kopieren" puts it into the clipboard (V15).
    await allowClipboard(page);
    await handover.getByRole("button", { name: "Kopieren: Passwort" }).click();
    await expect(handover.getByRole("button", { name: "Kopiert: Passwort" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(temporaryPassword);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await handover.getByRole("button", { name: "Schließen" }).first().click();
    await expect(handover).toHaveCount(0);
    await expect(page.getByText(email)).toBeVisible();

    // The name is changed right in the row (V12): a click, the new name, Enter.
    await page.getByRole("button", { name: `Name ändern: ${person}` }).click();
    const nameField = page.getByRole("textbox", { name: `Name von ${person}` });
    await expect(nameField).toBeFocused();
    await nameField.fill(`${person} B`);
    await nameField.press("Enter");
    const changed = page.getByRole("button", { name: `Name ändern: ${person} B` });
    await expect(changed).toBeFocused();
    await page.reload();
    await expect(changed).toBeVisible();
    // And back, for the rest of the test; Escape in between gives a change up.
    await changed.click();
    await page.keyboard.type("Verworfen");
    await page.keyboard.press("Escape");
    await expect(changed).toBeFocused();
    await changed.click();
    await page.keyboard.type(person);
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: `Name ändern: ${person}`, exact: true }),
    ).toBeFocused();

    // The rule for the sign-in has a page of its own (V26).
    await openSection("Anmeldung");
    await expect(page.getByRole("heading", { level: 2, name: "Anmeldung" })).toBeVisible();
    await expect(
      page.getByRole("switch", { name: "Zwei-Faktor-Anmeldung für alle zur Pflicht machen" }),
    ).toBeVisible();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);

    // The new account works.
    const visitor = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
    });
    const login = { data: { email, password: temporaryPassword } };
    expect((await visitor.post("/api/auth/login", login)).status()).toBe(200);

    // Team with the new user as member: created in a dialog, the members chosen at the row.
    await openSection("Teams");
    await expect(page.getByRole("heading", { level: 2, name: "Teams" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
    const team = `Team ${tag}`;
    await page.getByRole("button", { name: "Team anlegen" }).first().click();
    const teamDialog = page.getByRole("dialog", { name: "Team anlegen" });
    await teamDialog.getByLabel("Name des Teams").fill(team);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await teamDialog.getByRole("button", { name: "Team anlegen" }).click();
    await expect(teamDialog).toHaveCount(0);
    await page.getByRole("button", { name: `Mitglieder von ${team}: 0 Mitglieder` }).click();
    const members = page.getByRole("dialog", { name: `Mitglieder von ${team}` });
    await members.getByText(person, { exact: true }).click();
    await expect(members.getByRole("checkbox", { name: person })).toBeChecked();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(members).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: `Mitglieder von ${team}: 1 Mitglied` }),
    ).toBeVisible();
    // Renamed in the row, and back.
    await page.getByRole("button", { name: `Name ändern: ${team}` }).click();
    await page.keyboard.type(`${team} B`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: `Name ändern: ${team} B` })).toBeFocused();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);

    // Customer: created in a dialog, renamed in the row, archived from the menu of the row.
    await openSection("Kunden");
    await expect(page.getByRole("heading", { level: 2, name: "Kunden" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
    const customer = `Kunde ${tag}`;
    const code = `K${Date.now().toString(36).toUpperCase().slice(-8)}${testInfo.project.name === "phone" ? "P" : "D"}`;
    await page.getByRole("button", { name: "Kunde anlegen" }).first().click();
    const customerDialog = page.getByRole("dialog", { name: "Kunde anlegen" });
    await customerDialog.getByLabel("Name", { exact: true }).fill(`${customer} alt`);
    await customerDialog.getByLabel("Kürzel").fill(code);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await customerDialog.getByRole("button", { name: "Kunde anlegen" }).click();
    await expect(customerDialog).toHaveCount(0);
    await page.getByRole("button", { name: `Name ändern: ${customer} alt` }).click();
    await page.keyboard.type(customer);
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: `Name ändern: ${customer}`, exact: true }),
    ).toBeFocused();
    const customerRow = page
      .getByRole("list", { name: "Kunden" })
      .getByRole("listitem")
      .filter({ hasText: code });
    await customerRow.getByRole("button", { name: `Menü für ${customer}` }).click();
    await page.getByRole("menuitem", { name: "Archivieren" }).click();
    await expect(customerRow.getByText("Archiviert")).toBeVisible();
    await customerRow.getByRole("button", { name: `Menü für ${customer}` }).click();
    await expect(page.getByRole("menuitem", { name: "Wieder aktivieren" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);

    // Labels (A9): created in a dialog, renamed in the row, recoloured at once, deleted
    // after a question.
    const label = `Label ${tag}`.slice(0, 40);
    const renamed = `Eilig ${tag}`.slice(0, 40);
    await openSection("Labels");
    await expect(page.getByRole("heading", { level: 2, name: "Labels" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
    await page.getByRole("button", { name: "Label anlegen" }).first().click();
    const labelDialog = page.getByRole("dialog", { name: "Label anlegen" });
    await labelDialog.getByLabel("Name", { exact: true }).fill(label);
    await choose(labelDialog.getByRole("combobox", { name: "Farbe" }), "Blau");
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await labelDialog.getByRole("button", { name: "Label anlegen" }).click();
    await expect(labelDialog).toHaveCount(0);
    await page.getByRole("button", { name: `Name ändern: ${label}` }).click();
    await page.keyboard.type(renamed);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: `Name ändern: ${renamed}` })).toBeFocused();
    await choose(page.getByRole("combobox", { name: `Farbe von ${renamed}` }), "Rot");
    await expect(page.getByRole("combobox", { name: `Farbe von ${renamed}` })).toHaveText("Rot");
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await page.getByRole("button", { name: `Menü für ${renamed}` }).click();
    await page.getByRole("menuitem", { name: "Löschen" }).click();
    const labelQuestion = page.getByRole("alertdialog", { name: `Label „${renamed}“ löschen?` });
    await expect(labelQuestion.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    await labelQuestion.getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByRole("button", { name: `Name ändern: ${renamed}` })).toHaveCount(0);

    // Blocking stands in the menu of the row and asks first (V12, V52).
    await openSection("Benutzer");
    await page.getByRole("button", { name: `Menü für ${person}` }).click();
    await page.getByRole("menuitem", { name: "Sperren" }).click();
    const question = page.getByRole("alertdialog", { name: `Konto von ${person} sperren?` });
    await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await question.getByRole("button", { name: "Sperren" }).click();
    await expect(question).toHaveCount(0);
    await expect(
      list.getByRole("listitem").filter({ hasText: person }).getByText("Gesperrt"),
    ).toBeVisible();
    expect((await visitor.get("/api/auth/me")).status()).toBe(401);
    const refused = await visitor.post("/api/auth/login", login);
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "ACCOUNT_DISABLED" });
    await visitor.dispose();
  });
});

test.describe("the settings on a phone (V38)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("are a list in two groups; every section is one tap away, and one tap leads back", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the list is the layout of a phone");
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1, name: "Einstellungen" })).toBeVisible();
    const main = page.getByRole("main");
    const sections = page.getByRole("navigation", { name: "Bereiche" });
    // Two groups, and no section is open yet.
    await expect(sections.getByRole("list")).toHaveCount(2);
    // Without "Schnittstellen", which shows while webhooks are allowed (webhooks.spec.ts).
    await expect(
      sections
        .getByRole("list", { name: "Persönlich" })
        .getByRole("link")
        .filter({ hasNotText: "Schnittstellen" }),
    ).toHaveCount(7);
    await expect(sections.getByRole("list", { name: "Verwaltung" }).getByRole("link")).toHaveCount(
      9,
    );
    await expect(main.getByRole("heading", { level: 2 })).toHaveCount(0);
    // No word is cut off and nothing lies beyond the screen.
    expect(
      await sections.getByRole("link").evaluateAll((links) =>
        links
          .filter((link) => {
            const word = link.querySelector("span");
            return word !== null && word.scrollWidth > word.clientWidth;
          })
          .map((link) => link.textContent),
      ),
    ).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);

    const names = (await sections.getByRole("link").allInnerTexts()).filter(
      (name) => name !== "Schnittstellen",
    );
    expect(names).toHaveLength(16);
    for (const name of names) {
      // One tap opens the section: its heading shows, the list is gone.
      await sections.getByRole("link", { name, exact: true }).click();
      await expect(main.getByRole("heading", { level: 2 }).first()).toBeVisible();
      await expect(sections).toHaveCount(0);
      expect(await pageOverflow(page), name).toBeLessThanOrEqual(0);
      // One tap on "Einstellungen" leads back to the list: any other section is two taps away.
      await main.getByRole("link", { name: "Einstellungen", exact: true }).click();
      await expect(sections).toBeVisible();
      await expect(page).toHaveURL(/\/settings$/);
    }
  });
});

test.describe("a member and the administration", () => {
  test("sees only the personal sections and gets nothing from the API", async ({
    page,
    account,
  }) => {
    await page.goto("/settings");
    await expect(
      page
        .getByRole("navigation", { name: "Bereiche" })
        .getByRole("link")
        .filter({ hasNotText: "Schnittstellen" }),
    ).toHaveText([
      "Darstellung",
      "Arbeitsweise",
      "Vorlagen",
      "Profil",
      "Benachrichtigungen",
      "Sicherheit",
      "Export",
    ]);

    for (const path of [
      "/settings/users",
      "/settings/teams",
      "/settings/customers",
      "/settings/labels",
      "/settings/system",
    ]) {
      await page.goto(path);
      await expect(page.getByText("Diese Seite gibt es nicht.")).toBeVisible();
    }

    // Direct calls with the member's own session.
    const refusals = [
      await account.api.get("/api/users"),
      await account.api.post("/api/users", { data: { email: "x@hakerl.example", name: "X" } }),
      await account.api.post("/api/teams", { data: { name: "Eigenes Team" } }),
      await account.api.post("/api/customers", { data: { name: "Eigener Kunde", code: "EIG" } }),
      await account.api.get("/api/admin/projects/ownerless"),
      await account.api.get("/api/system"),
      await account.api.post("/api/system/mail/test"),
    ];
    for (const response of refusals) {
      expect(response.status()).toBe(403);
      expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    }
  });

  test("manages the own profile and sessions", async ({ page, account }) => {
    await page.goto("/settings/profile");
    await expect(page.getByLabel("E-Mail-Adresse")).toHaveValue(account.email);
    await page.getByLabel("Kürzel").fill("ET");
    await choose(page.getByLabel("Zeitzone"), "Europe/Vienna");
    await page.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(page.getByText("Gespeichert.")).toBeVisible();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);

    await page.goto("/settings/security");
    await expect(page.getByRole("heading", { name: "Aktive Sitzungen" })).toBeVisible();
    await expect(page.getByText("Diese Sitzung")).toBeVisible();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
  });
});

test.describe("Einstellungen → System (D4)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("shows the version, the address of the app and the mail server to an admin", async ({
    page,
  }) => {
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    await page.goto("/settings/system");
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 2, name: "System" })).toBeVisible();
    await expect(main.getByText(/^Hakerl \d+\.\d+\.\d+$/)).toBeVisible();
    await expect(main.getByRole("textbox", { name: "Adresse", exact: true })).toBeVisible();
    // Nothing is changed yet: "Speichern" is locked; with no server stored, so is the test.
    const mail = main.getByRole("region", { name: "E-Mail-Server" });
    await expect(mail.getByRole("textbox", { name: "Server", exact: true })).toBeVisible();
    await expect(mail.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    // The keyboard reaches the encryption and changes it with the arrow keys.
    await mail.getByRole("radio", { name: "STARTTLS" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(mail.getByRole("radio", { name: "TLS", exact: true })).toBeChecked();
    await expect(mail.getByRole("textbox", { name: "Port" })).toHaveValue("465");
  });
});

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import type { Page } from "@playwright/test";

import {
  ADMIN,
  AI_STAND_IN,
  CSRF,
  expect,
  MEMBER,
  NO_STAND_IN,
  test,
} from "../support/fixtures.js";
import { freshAccount } from "../support/fresh-account.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

/** The way into „Aufgaben aus Text oder Bild“: words in the header (V56), the full name on a phone. */
const CAPTURE = /^(Aufgaben aus|Aus) Text oder Bild$/;

// K6 in the browser: the admin stores the API key and switches the AI on; the owner of a
// project switches it off for the project. The AI settings belong to the whole installation,
// so only one test changes them (in the desktop run) and puts them back at its end.

const KEY = "sk-ant-api03-nur-ein-e2e-schluessel-7c1d";

/** Shows a sub-page of the AI settings. The choice goes through the address, so it shows a moment after the click. */
async function showTab(page: Page, name: string): Promise<void> {
  const part = page
    .getByRole("radiogroup", { name: "Unterseite" })
    .getByRole("radio", { name, exact: true });
  await part.click();
  await expect(part).toBeChecked();
}

// The tests of this file that change the settings of the installation run one after the
// other, never side by side.
test.describe.configure({ mode: "serial" });

test.describe("Einstellungen → KI (K6)", () => {
  // Starts signed out and signs in as the seeded admin through the interface.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("four sub-pages that fit and can be operated: names, targets, nothing beyond the edge (V25)", async ({
    page,
  }, testInfo) => {
    const desktop = testInfo.project.name === "desktop";
    if (desktop) await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/settings/ai");
    await page.getByLabel("E-Mail-Adresse").fill(ADMIN.email);
    await page.getByLabel("Passwort").fill(ADMIN.password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "KI" })).toBeVisible();
    const tabs = page.getByRole("radiogroup", { name: "Unterseite" });
    await expect(tabs.getByRole("radio")).toHaveCount(4);
    // What each sub-page shows, and whether it has to fit into 1440 × 900 without scrolling.
    // "Verbrauch" is a list that grows with every call.
    const pages = [
      { name: "Allgemein", holds: page.getByRole("switch", { name: "KI-Funktionen" }), fits: true },
      { name: "Budget", holds: page.getByLabel("Monatsbudget in US-Dollar"), fits: true },
      { name: "Modelle", holds: page.getByLabel("Aufgabe ausarbeiten"), fits: true },
      // Sub-pages seen once stay on the page, hidden: the name of the field is exact.
      { name: "Verbrauch", holds: page.getByRole("combobox", { name: "Monat" }), fits: false },
    ];
    for (const { name, holds, fits } of pages) {
      await showTab(page, name);
      const area = page.getByRole("region", { name, exact: true });
      await expect(area).toBeVisible();
      await expect(holds).toBeVisible();
      // One sub-page at a time (V25), and one button "Speichern" at most (V11).
      for (const other of pages) {
        if (other.name !== name) {
          await expect(page.getByRole("region", { name: other.name, exact: true })).toHaveCount(0);
        }
      }
      expect(await area.getByRole("button", { name: /speichern/i }).count()).toBeLessThanOrEqual(1);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      if (process.env["SHOTS"]) {
        await page.screenshot({
          path: `${process.env["SHOTS"]}/ai-${name}-${testInfo.project.name}.png`,
        });
      }
      if (desktop && fits) {
        const box = await area.boundingBox();
        expect(
          box ? box.y + box.height : 0,
          `„${name}“ fits without scrolling`,
        ).toBeLessThanOrEqual(900);
      }
    }

    // The bar of the budget (V18): the filling is as long as the share that is spent, so
    // at 0 % there is none.
    await showTab(page, "Allgemein");
    const meter = page.getByRole("meter", { name: "Verbrauchtes Budget" });
    const share = Number(await meter.getAttribute("aria-valuenow")) / 100;
    const track = await meter.boundingBox();
    const filling = await meter.locator("[data-fill]").boundingBox();
    expect(track?.height).toBe(6);
    expect(Math.abs((filling?.width ?? 0) - (track?.width ?? 0) * share)).toBeLessThanOrEqual(
      (track?.width ?? 0) * 0.006,
    );
    // "Budget ändern" leads to the sub-page with the form.
    await page.getByRole("button", { name: "Budget ändern" }).click();
    await expect(page.getByRole("region", { name: "Budget", exact: true })).toBeVisible();
    await expect(tabs.getByRole("radio", { name: "Budget" })).toBeChecked();
  });

  test("an admin stores the key and switches the AI on; an owner switches it off for a project", async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const status = async (query = "") =>
      (await (await account.api.get(`/api/ai/status${query}`)).json()) as {
        available: boolean;
        blockedBy: string | null;
      };
    try {
      expect(await status()).toMatchObject({ available: false, blockedBy: "OFF" });

      await page.goto("/settings/ai");
      await page.getByLabel("E-Mail-Adresse").fill(ADMIN.email);
      await page.getByLabel("Passwort").fill(ADMIN.password);
      await page.getByRole("button", { name: "Anmelden" }).click();
      const keys = page.getByRole("region", { name: "Allgemein", exact: true });
      await expect(
        keys.getByText("Es ist kein Schlüssel gespeichert.", { exact: true }),
      ).toBeVisible();

      // The key: typed like a password in a dialog, stored, and from then on only its last
      // characters.
      const store = keys.getByRole("button", { name: "Schlüssel hinterlegen" });
      await store.click();
      const dialog = page.getByRole("dialog", { name: "API-Schlüssel" });
      const field = dialog.getByLabel("Neuer Schlüssel");
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("type", "password");
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      // Escape closes it and gives the focus back; nothing is stored.
      await field.fill("sk-ant-vertippt");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(store).toBeFocused();
      await store.click();
      await expect(field).toHaveValue("");
      await field.fill(KEY);
      await dialog.getByRole("button", { name: "Speichern" }).click();
      await expect(
        keys.getByText("Gespeichert, endet auf „7c1d“. Er verlässt den Server nicht."),
      ).toBeVisible();
      await expect(dialog).toHaveCount(0);
      expect(await page.content()).not.toContain(KEY);
      // The server keeps it to itself as well.
      const settings = await admin.get("/api/ai/settings");
      expect(await settings.text()).not.toContain(KEY);
      expect(await settings.json()).toMatchObject({ hasKey: true, keyHint: "7c1d" });

      // The connection is checked before the AI is switched on (I12). Each model answers.
      if (AI_STAND_IN) {
        await keys.getByRole("button", { name: "Verbindung prüfen" }).click();
        await expect(keys.getByText(/ antwortet\.$/).first()).toBeVisible();
        await expect(keys.getByText(/^Die Prüfung hat .+ gekostet/)).toBeVisible();
        await expectNoAccessibilityViolations(page);
        expect(await tooSmallTargets(page)).toEqual([]);
        expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      }

      // The switch saves at once and says in words how it stands.
      const box = page.getByRole("switch", { name: "KI-Funktionen" });
      await box.check();
      await expect(page.getByText("Die KI ist an.")).toBeVisible();
      await expect.poll(async () => (await status()).available).toBe(true);
      // Still there after a reload.
      await page.reload();
      await expect(page.getByRole("switch", { name: "KI-Funktionen" })).toBeChecked();
      await expect(
        keys.getByText("Gespeichert, endet auf „7c1d“. Er verlässt den Server nicht."),
      ).toBeVisible();

      // Budget: a comma as people type it. The button is locked until something is changed.
      await showTab(page, "Budget");
      const limits = page.getByRole("region", { name: "Budget", exact: true });
      const save = limits.getByRole("button", { name: "Speichern" });
      await expect(save).toBeDisabled();
      await limits.getByLabel("Monatsbudget in US-Dollar").fill("12,5");
      await save.click();
      await expect(limits.getByText("Gespeichert")).toBeVisible();
      // The sub-page stays open after a reload, and "Allgemein" shows the new budget.
      await page.reload();
      await expect(limits.getByLabel("Monatsbudget in US-Dollar")).toHaveValue("12,5");
      await showTab(page, "Allgemein");
      await expect(keys.getByText(/von 12,50\s\$ verbraucht/)).toBeVisible();

      // A project of somebody else: its owner (the account of this worker) switches the AI
      // off for it, in a browser of their own.
      const { id } = (await (
        await account.api.post("/api/projects", {
          data: { name: `KI-Schalter ${Date.now()}`, visibility: "PRIVATE" },
        })
      ).json()) as { id: string };
      const owner = await page
        .context()
        .browser()
        ?.newContext({
          storageState: account.storageState,
          ...(baseURL ? { baseURL } : {}),
        });
      if (!owner) throw new Error("no browser");
      const ownerPage = await owner.newPage();
      await ownerPage.goto(`/projects/${id}/settings`);
      const ai = ownerPage.getByRole("region", { name: "KI", exact: true });
      const allow = ai.getByRole("switch", { name: "KI für dieses Projekt erlauben" });
      await expect(allow).toBeChecked();
      await expectNoAccessibilityViolations(ownerPage);
      expect(await tooSmallTargets(ownerPage)).toEqual([]);
      await allow.uncheck();
      await expect
        .poll(async () => (await status(`?projectId=${id}`)).blockedBy)
        .toBe("PROJECT_OFF");
      // Elsewhere the AI stays usable for the owner.
      expect(await status()).toMatchObject({ available: true });
      await owner.close();

      // Removing the key takes two steps, and switches the AI off for everybody.
      await keys.getByRole("button", { name: "Schlüssel löschen" }).click();
      await keys.getByRole("button", { name: "Wirklich löschen" }).click();
      await expect(
        keys.getByText("Es ist kein Schlüssel gespeichert.", { exact: true }),
      ).toBeVisible();
      await expect.poll(async () => (await status()).blockedBy).toBe("OFF");
    } finally {
      // The settings as every other test expects them: off, no key, the budget of the start.
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false, monthlyBudgetUsd: 20 } });
      await admin.dispose();
    }
  });
});

/** Opens the menu "KI" of the task and chooses a function of it (Phase 8c). */
async function askAi(page: Page, name: string) {
  await page
    .getByRole("region", { name: "KI", exact: true })
    .getByRole("button", { name: "KI", exact: true })
    .click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: new RegExp(`^${name}`) })
    .click();
}

test.describe("the AI in a task (K1, K3, K5, K8, K11, K15)", () => {
  test("Zusammenfassen and Ausarbeiten: suggestions that change nothing until the user says so", async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    try {
      // The AI is on for the installation; the model is a stand-in (AI_STUB) that calls nobody.
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      const spentBefore = (
        (await (await admin.get("/api/ai/settings")).json()) as {
          spentUsd: number;
        }
      ).spentUsd;

      const tag = `${Date.now()}`;
      const { id: projectId } = (await (
        await account.api.post("/api/projects", {
          data: { name: `KI ${tag}`, visibility: "PRIVATE" },
        })
      ).json()) as { id: string };
      const { id } = (await (
        await account.api.post(`/api/projects/${projectId}/tasks`, {
          data: { title: `Router tauschen ${tag}`, description: "Der alte Router fällt oft aus." },
        })
      ).json()) as { id: string };
      await account.api.post(`/api/tasks/${id}/comments`, {
        data: { body: "Wartungsfenster am Freitag ist bestätigt." },
      });

      await page.goto(`/tasks/${id}`);
      const ai = page.getByRole("region", { name: "KI", exact: true });
      const button = ai.getByRole("button", { name: "KI", exact: true });
      // The button says where the text goes (K8), and so does the foot of its menu.
      await expect(button).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      await button.click();
      const menu = page.getByRole("menu");
      await expect(menu.getByText("Sendet den Text an Anthropic.")).toBeVisible();
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      await menu.getByRole("menuitem", { name: /^Zusammenfassen/ }).click();
      const result = ai.getByRole("region", { name: "Zusammenfassung der KI" });
      await expect(result.getByText(/^Die Aufgabe ist in Arbeit\./)).toBeVisible();
      await expect(result.getByRole("listitem")).toHaveText([
        "Termin mit dem Kunden bestätigen",
        "Zugangsdaten prüfen",
      ]);
      await expect(result.getByRole("status")).toHaveText("Die Zusammenfassung ist fertig.");
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

      // Nothing was changed by the AI itself (K5): the task has its one comment.
      const comments = page.getByRole("region", { name: "Kommentare" });
      await expect(comments.getByText("Wartungsfenster am Freitag ist bestätigt.")).toBeVisible();
      await expect(comments.getByText(/Zusammenfassung \(KI\)/)).toHaveCount(0);
      // The call is in the log with its cost, and counted against today's calls.
      const settings = (await (await admin.get("/api/ai/settings")).json()) as { spentUsd: number };
      expect(settings.spentUsd).toBeGreaterThan(spentBefore);
      const left = (await (await account.api.get("/api/ai/status")).json()) as {
        remainingToday: number;
      };
      expect(left.remainingToday).toBeLessThan(30);

      // Kept on request: the summary becomes a comment of the user.
      await result.getByRole("button", { name: "Als Kommentar speichern" }).click();
      await expect(result.getByText("Als Kommentar gespeichert.")).toBeVisible();
      await expect(
        comments.getByText(/Zusammenfassung \(KI\): Die Aufgabe ist in Arbeit\./),
      ).toBeVisible();
      await result.getByRole("button", { name: "Schließen" }).click();
      await expect(result).toHaveCount(0);

      // K1: the AI works the task out. The plan can be edited; nothing changes before
      // "Übernehmen" (K5).
      await askAi(page, "Ausarbeiten");
      const plan = ai.getByRole("region", { name: "Vorschlag der KI" });
      await expect(plan.getByRole("textbox", { name: "Schritt 1" })).toHaveValue(
        "Bestand aufnehmen",
      );
      await expect(plan.getByRole("textbox", { name: "Schritt 3" })).toHaveValue(
        "Prüfen und dokumentieren",
      );
      await expect(plan.getByRole("button", { name: "Übernehmen" })).toHaveAccessibleDescription(
        "3 Schritte werden Unteraufgaben. Die Beschreibung bekommt am Ende einen Abschnitt.",
      );
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      // The same on a phone.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(plan.getByRole("textbox", { name: "Schritt 1" })).toBeVisible();
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      expect(await tooSmallTargets(page)).toEqual([]);
      await expectNoAccessibilityViolations(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const checklist = page.getByRole("region", { name: "Unteraufgaben" });
      await expect(checklist.getByRole("checkbox")).toHaveCount(0);

      // The second step is left out, the first renamed; then the rest is taken over.
      await plan.getByRole("checkbox", { name: "Schritt 2 übernehmen" }).uncheck();
      await plan.getByRole("textbox", { name: "Schritt 1" }).fill("Bestand aufnehmen und prüfen");
      await plan.getByRole("checkbox", { name: "Risiken" }).uncheck();
      await plan.getByRole("button", { name: "Übernehmen" }).click();
      await expect(ai.getByText("Der Vorschlag wurde übernommen.")).toBeVisible();
      await expect(plan).toHaveCount(0);
      await expect(ai.getByRole("button", { name: "KI", exact: true })).toBeFocused();
      // Two checklist items, in order, not checked off.
      await expect(checklist.getByRole("checkbox")).toHaveCount(2);
      await expect(
        checklist.getByRole("checkbox", { name: /Bestand aufnehmen und prüfen/ }),
      ).not.toBeChecked();
      await expect(
        checklist.getByRole("checkbox", { name: /Prüfen und dokumentieren/ }),
      ).toBeVisible();
      await expect(checklist.getByRole("checkbox", { name: /Umsetzen/ })).toHaveCount(0);
      // The description has the section at its end, without the part that was left out.
      const description = page.getByRole("region", { name: "Beschreibung" });
      await expect(description.getByText("Der alte Router fällt oft aus.")).toBeVisible();
      await expect(description.getByRole("heading", { name: "Ausarbeitung (KI)" })).toBeVisible();
      await expect(description.getByText("Voraussetzungen")).toBeVisible();
      await expect(description.getByText("Risiken")).toHaveCount(0);
      await expect(description.getByText(/Aufwand:/)).toBeVisible();
      // Still there after a reload: it was saved, not only shown.
      await page.reload();
      await expect(
        page
          .getByRole("region", { name: "Beschreibung" })
          .getByRole("heading", { name: "Ausarbeitung (KI)" }),
      ).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Unteraufgaben" }).getByRole("checkbox"),
      ).toHaveCount(2);

      // On a phone: the same, and nothing reaches beyond the edge.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await askAi(page, "Zusammenfassen");
      await expect(result.getByRole("status")).toHaveText("Die Zusammenfassung ist fertig.");
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      expect(await tooSmallTargets(page)).toEqual([]);
      await result.getByRole("button", { name: "Verwerfen" }).click();
      await expect(result).toHaveCount(0);

      // Switched off for the project by its owner: no AI in its tasks any more.
      await account.api.put(`/api/projects/${projectId}/ai`, { data: { enabled: false } });
      await page.reload();
      await expect(page.getByRole("region", { name: "Kommentare" })).toBeVisible();
      await expect(page.getByRole("region", { name: "KI", exact: true })).toHaveCount(0);
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
    }
  });
});

test.describe("Websuche beim Ausarbeiten (K10)", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`the admin allows it, a user turns it on, the sources come along (${scheme})`, async ({
      browser,
      baseURL,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
      test.skip(!AI_STAND_IN, NO_STAND_IN);
      const context = await browser.newContext({
        ...(baseURL ? { baseURL } : {}),
        colorScheme: scheme,
        extraHTTPHeaders: CSRF,
        storageState: { cookies: [], origins: [] },
      });
      const admin = context.request;
      expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
      const page = await context.newPage();
      const onEverySize = async () => {
        for (const [width, height] of [
          [390, 844],
          [1280, 900],
        ] as const) {
          await page.setViewportSize({ width, height });
          await atRest(page);
          await expectNoAccessibilityViolations(page);
          expect(await tooSmallTargets(page)).toEqual([]);
          expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
        }
      };
      try {
        await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } });
        await admin.put("/api/ai/settings", { data: { enabled: true } });
        await page.goto("/settings/ai");
        await page.getByRole("switch", { name: "Websuche erlauben" }).click();
        const limits = page.getByRole("form", { name: "Grenzen der Websuche" });
        await limits.getByLabel("Suchen je Aufruf, höchstens").fill("2");
        await limits.getByLabel("Nur auf diesen Seiten suchen").fill("https://example.com/");
        await limits.scrollIntoViewIfNeeded();
        await onEverySize();
        await limits.getByRole("button", { name: "Speichern" }).click();
        await expect(limits.getByLabel("Nur auf diesen Seiten suchen")).toHaveValue("example.com");

        const { id: projectId } = (await (
          await admin.post("/api/projects", {
            data: { name: `Websuche ${String(Date.now())}`, visibility: "PRIVATE" },
          })
        ).json()) as { id: string };
        const { id } = (await (
          await admin.post(`/api/projects/${projectId}/tasks`, {
            data: { title: "WLAN-Controller umziehen" },
          })
        ).json()) as { id: string };
        await page.goto(`/tasks/${id}`);
        const ai = page.getByRole("region", { name: "KI", exact: true });
        await ai.getByRole("button", { name: "KI", exact: true }).click();
        const menu = page.getByRole("menu");
        const web = menu.getByRole("menuitemcheckbox", { name: /^Dabei im Netz nachschlagen/ });
        await expect(web).not.toBeChecked();
        await web.click();
        await expect(web).toBeChecked();
        await onEverySize();
        await menu.getByRole("menuitem", { name: /^Ausarbeiten/ }).click();
        await expect(ai.getByText(/Sucht im Netz: „WLAN-Controller Migration/)).toBeVisible();
        const plan = ai.getByRole("region", { name: "Vorschlag der KI" });
        const link = plan.getByRole("link", { name: /Umstieg Schritt für Schritt/ });
        await expect(link).toHaveAttribute("href", "https://example.com/umstieg");
        await link.scrollIntoViewIfNeeded();
        await onEverySize();
        await plan.getByRole("button", { name: "Übernehmen" }).click();
        await expect(
          page
            .getByRole("region", { name: "Beschreibung" })
            .getByRole("link", { name: "Beispiel: Umstieg Schritt für Schritt" }),
        ).toHaveAttribute("href", "https://example.com/umstieg");

        // Not allowed any more: the choice is gone, the rest of the AI stays.
        await admin.put("/api/ai/settings", { data: { webSearch: { allowed: false } } });
        await page.reload();
        await ai.getByRole("button", { name: "KI", exact: true }).click();
        await expect(menu.getByRole("menuitem", { name: /^Ausarbeiten/ })).toBeVisible();
        await expect(menu.getByRole("menuitemcheckbox")).toHaveCount(0);
      } finally {
        await admin.delete("/api/ai/settings/key");
        await admin.put("/api/ai/settings", {
          data: { enabled: false, webSearch: { allowed: false, maxSearches: 3, domains: [] } },
        });
        await context.close();
      }
    });
  }
});

test.describe("Schreddern and Risiko-Check in a task (K11, K15)", () => {
  test("steps with minutes go into the checklist, a hint becomes a comment, only when asked", async ({
    browser,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    // An account of its own: the limit of calls per minute is per person.
    const { context, api, inboxId, page } = await freshAccount(browser, baseURL ?? "");
    try {
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      const { id } = (await (
        await api.post(`/api/projects/${inboxId}/tasks`, {
          data: { title: "Router tauschen", description: "Der alte Router fällt oft aus." },
        })
      ).json()) as { id: string };
      await page.goto(`/tasks/${id}`);
      const ai = page.getByRole("region", { name: "KI", exact: true });
      const checklist = page.getByRole("region", { name: "Unteraufgaben" });
      const comments = page.getByRole("region", { name: "Kommentare" });

      // K11: the task in steps with minutes; nothing changes before "Übernehmen".
      await askAi(page, "Schreddern");
      const shred = ai.getByRole("region", { name: "Schreddern" });
      await expect(shred.getByRole("textbox", { name: "Titel von Schritt 1" })).toHaveValue(
        "Bestand aufnehmen",
      );
      await expect(shred.getByText(/4 Schritte gewählt · 105 Min\./)).toBeVisible();
      await expect(checklist.getByRole("checkbox")).toHaveCount(0);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      // K9: "Nachschärfen" asks once more with a wish; the steps come anew, nothing is kept.
      await shred.getByRole("button", { name: "Nachschärfen" }).click();
      await expect(shred.getByRole("textbox", { name: "Was soll anders werden?" })).toBeVisible();
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        await expectNoAccessibilityViolations(page);
        expect(await tooSmallTargets(page)).toEqual([]);
      }
      await shred.getByRole("textbox", { name: "Was soll anders werden?" }).fill("Kürzer");
      await page.keyboard.press("Enter");
      await expect(shred.getByText(/4 Schritte gewählt · 105 Min\./)).toBeVisible();
      await expect(shred).toBeFocused();
      await expect(checklist.getByRole("checkbox")).toHaveCount(0);
      await shred.getByRole("checkbox", { name: "Übernehmen: Funktion prüfen" }).uncheck();
      await shred.getByRole("button", { name: "3 Schritte übernehmen" }).click();
      await expect(ai.getByText("Die Schritte stehen jetzt in der Checkliste.")).toBeVisible();
      await expect(checklist.getByRole("checkbox")).toHaveCount(3);
      await expect(checklist.getByText("noch 85 Min.")).toBeVisible();
      await expect(
        checklist.getByRole("textbox", { name: "Minuten für Umbau im Wartungsfenster" }),
      ).toHaveValue("60");

      // K15: two hints; one becomes a comment by the user, beginning with "Risiko-Check:".
      await askAi(page, "Risiko-Check");
      const risk = ai.getByRole("region", { name: "Risiko-Check" });
      await expect(risk.getByText("Keine Sicherung vorhanden")).toBeVisible();
      await expect(comments.getByText(/^Risiko-Check:/)).toHaveCount(0);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      await risk
        .getByRole("listitem")
        .first()
        .getByRole("button", { name: "Als Kommentar" })
        .click();
      await expect(comments.getByText(/^Risiko-Check: Keine Sicherung vorhanden/)).toBeVisible();
      await expect(comments.getByText("Ida Ordnung")).toBeVisible();
      await risk.getByRole("button", { name: "Schließen" }).click();
      await expect(risk).toHaveCount(0);
      await expect(ai.getByRole("button", { name: "KI", exact: true })).toBeFocused();
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
      await context.close();
    }
  });
});

/** Moves the pointer onto the middle of a card and follows it while the board makes room. */
async function restOn(page: Page, card: ReturnType<Page["getByRole"]>) {
  let last = "";
  for (let round = 0; round < 6; round++) {
    const box = await card.boundingBox();
    if (!box) throw new Error("The card is not on the page");
    const at = `${String(Math.round(box.x))}:${String(Math.round(box.y))}`;
    if (at === last) return;
    last = at;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    // The cards that make room glide for a moment.
    await page.waitForTimeout(250);
  }
}

test.describe("Zusammenführen on the board (K14)", () => {
  test("holding a card on the middle of another opens the preview, passing over does not", async ({
    browser,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const { context, api, page } = await freshAccount(browser, baseURL ?? "");
    try {
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      const project = (await (
        await api.post("/api/projects", { data: { name: "Netzwerk", visibility: "PRIVATE" } })
      ).json()) as { id: string };
      const { columns } = (await (await api.get(`/api/projects/${project.id}/board`)).json()) as {
        columns: { id: string; name: string }[];
      };
      const [open, doing] = columns;
      if (!open || !doing) throw new Error("The project has no two columns");
      const add = async (title: string, columnId: string) =>
        (
          (await (
            await api.post(`/api/projects/${project.id}/tasks`, { data: { title, columnId } })
          ).json()) as { id: string }
        ).id;
      await add("Router tauschen", open.id);
      await add("Neuen Router bestellen", doing.id);

      await page.goto(`/projects/${project.id}`);
      const board = page.getByRole("group", { name: "Board" });
      const lane = (name: string) => board.getByRole("region", { name, exact: true });
      const card = (title: string) => board.locator("[data-card]").filter({ hasText: title });
      const target = card("Router tauschen");
      const source = card("Neuen Router bestellen");
      await expect(target).toBeVisible();

      // Passing over the other card without stopping sorts the card in as always.
      const from = await source.boundingBox();
      const end = await lane(open.name)
        .getByRole("button", { name: `Aufgabe in ${open.name} anlegen` })
        .boundingBox();
      if (!from || !end) throw new Error("Card or column is not on the page");
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 3 });
      await restOn(page, target);
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
      await page.mouse.up();
      await expect(lane(open.name).getByRole("article")).toHaveCount(2);
      await expect(
        lane(open.name).getByRole("article", { name: "Neuen Router bestellen" }),
      ).toBeVisible();
      await expect(page.getByRole("dialog", { name: "Zusammenführen" })).toHaveCount(0);

      // Resting on its middle for a second: both glow, the card below says what comes.
      const start = await source.boundingBox();
      if (!start) throw new Error("The card is not on the page");
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2 - 10, {
        steps: 3,
      });
      await restOn(page, target);
      await expect(target.locator("[data-merge-target]")).toHaveText("Zusammenführen", {
        timeout: 3000,
      });
      await page.mouse.up();
      const dialog = page.getByRole("dialog", { name: "Zusammenführen" });
      await expect(dialog.getByRole("textbox", { name: "Titel" })).toHaveValue(
        "Router tauschen und Netz prüfen",
      );
      await expect(dialog.getByRole("region", { name: "Router tauschen" })).toBeVisible();
      await expect(dialog.getByRole("region", { name: "Neuen Router bestellen" })).toBeVisible();
      // Nothing has changed yet (the board behind the dialog is hidden from screen readers).
      await expect(board.locator("[data-card]")).toHaveCount(2);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);

      await dialog.getByRole("button", { name: "Zusammenführen" }).click();
      const notice = page.locator("[data-notices]");
      await expect(
        notice.getByText("Zusammengeführt zu „Router tauschen und Netz prüfen“."),
      ).toBeVisible();
      await expect(lane(open.name).getByRole("article")).toHaveText([
        /^Router tauschen und Netz prüfen/,
      ]);

      // "Rückgängig": both as they were.
      await notice.getByRole("button", { name: "Rückgängig" }).click();
      await expect(lane(open.name).getByRole("article", { name: "Router tauschen" })).toBeVisible();
      await expect(
        lane(open.name).getByRole("article", { name: "Neuen Router bestellen" }),
      ).toBeVisible();
      await expect(lane(open.name).getByRole("article")).toHaveCount(2);
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
      await context.close();
    }
  });
});

test.describe("Übergabe (K16)", () => {
  test("a report for a deputy, edited, then handed over with a comment on each task", async ({
    browser,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const { context, api, page } = await freshAccount(browser, baseURL ?? "");
    try {
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      const me = (await (await api.get("/api/auth/me")).json()) as { id: string };
      const directory = (await (await api.get("/api/directory/users")).json()) as {
        id: string;
        name: string;
      }[];
      const max = directory.find((person) => person.name === MEMBER.name);
      if (!max) throw new Error("Max is not in the directory");
      const project = (await (
        await api.post("/api/projects", { data: { name: "Vertretung", visibility: "PRIVATE" } })
      ).json()) as { id: string };
      await api.put(`/api/projects/${project.id}/shares`, {
        data: { users: [{ userId: max.id, role: "EDIT" }] },
      });
      const task = async (title: string) =>
        (
          (await (
            await api.post(`/api/projects/${project.id}/tasks`, {
              data: { title, assigneeIds: [me.id] },
            })
          ).json()) as { id: string }
        ).id;
      const router = await task("Router tauschen");
      await task("Angebot schreiben");

      await page.goto("/my-day");
      await page.getByRole("button", { name: "Menü von Ida Ordnung" }).click();
      await page.getByRole("menuitem", { name: "Übergabe" }).click();
      const dialog = page.getByRole("dialog", { name: "Übergabe" });
      await choose(dialog.getByRole("combobox", { name: "An wen" }), MEMBER.name);
      await dialog.getByRole("button", { name: "Bericht erstellen" }).click();
      await expect(dialog.getByRole("textbox", { name: "Zusammenfassung" })).toHaveValue(
        /zwei Aufgaben an/,
      );
      await expect(
        dialog.getByRole("textbox", { name: "Nächster Schritt: Router tauschen" }),
      ).toHaveValue("Termin mit dem Kunden abstimmen.");
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      await dialog.getByRole("checkbox", { name: "Übergeben: Angebot schreiben" }).uncheck();
      await dialog.getByRole("button", { name: "Übergeben", exact: true }).click();
      await expect(dialog.getByText(`1 Aufgabe an ${MEMBER.name} übergeben.`)).toBeVisible();

      const details = (await (await api.get(`/api/tasks/${router}`)).json()) as {
        assignees: { id: string }[];
      };
      expect(details.assignees.map((person) => person.id)).toContain(max.id);
      const comments = (await (await api.get(`/api/tasks/${router}/comments`)).json()) as {
        body: string;
      }[];
      expect(comments.at(-1)?.body).toBe(
        `Übergabe an @${MEMBER.name}.\nStand: Das Ersatzgerät ist bestellt.\nNächster Schritt: Termin mit dem Kunden abstimmen.`,
      );
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
      await context.close();
    }
  });
});

test.describe("the style inventory of the AI and of Phase 8c (V53)", () => {
  test("every new surface keeps the looks of the building blocks", async ({
    browser,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    test.setTimeout(180_000);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const { context, api, inboxId, page } = await freshAccount(browser, baseURL ?? "");
    try {
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      await page.setViewportSize({ width: 1440, height: 900 });
      const me = (await (await api.get("/api/auth/me")).json()) as { id: string };
      const directory = (await (await api.get("/api/directory/users")).json()) as {
        id: string;
        name: string;
      }[];
      const max = directory.find((person) => person.name === MEMBER.name);
      const project = (await (
        await api.post("/api/projects", { data: { name: "Inventar", visibility: "PRIVATE" } })
      ).json()) as { id: string };
      await api.put(`/api/projects/${project.id}/shares`, {
        data: { users: [{ userId: max?.id ?? "", role: "EDIT" }] },
      });
      const add = async (projectId: string, title: string) =>
        (
          (await (
            await api.post(`/api/projects/${projectId}/tasks`, {
              data: { title, assigneeIds: [me.id], description: "Der alte Router fällt aus." },
            })
          ).json()) as { id: string }
        ).id;
      const router = await add(project.id, "Router tauschen");
      await add(project.id, "Neuen Router bestellen");
      for (const title of ["Drucker prüfen", "Lizenz verlängern"]) await add(inboxId, title);

      const all: Inventory[] = [];
      const take = async (where: string) => {
        await page.mouse.move(0, 0);
        await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
        await atRest(page);
        all.push(await collect(page, where));
      };

      // The two full screens.
      await page.goto("/inbox");
      await page.getByRole("button", { name: "Aufräumen" }).click();
      await expect(page.getByRole("dialog", { name: "„Meine Aufgaben“ aufräumen" })).toBeVisible();
      await take("„Meine Aufgaben“ aufräumen");
      await page.keyboard.press("Escape");
      await page.goto(`/tasks/${router}`);
      await page.getByRole("button", { name: "Menü der Aufgabe" }).click();
      await take("Menü der Aufgabe");
      await page.getByRole("menuitem", { name: "Fokus" }).click();
      await expect(page.getByRole("dialog", { name: /Fokus/ })).toBeVisible();
      await take("Fokus");
      await page.keyboard.press("Escape");

      // The menu "KI" and its views.
      const ai = page.getByRole("region", { name: "KI", exact: true });
      await ai.getByRole("button", { name: "KI", exact: true }).click();
      await take("Menü KI");
      await page
        .getByRole("menu")
        .getByRole("menuitem", { name: /^Schreddern/ })
        .click();
      await expect(ai.getByRole("textbox", { name: "Titel von Schritt 1" })).toBeVisible();
      await take("Schreddern");
      await ai.getByRole("button", { name: "Nachschärfen" }).click();
      await take("Nachschärfen");
      await askAi(page, "Risiko-Check");
      await expect(ai.getByRole("region", { name: "Risiko-Check" })).toBeVisible();
      await take("Risiko-Check");

      // Zusammenführen: the search and the preview.
      await page.getByRole("button", { name: "Menü der Aufgabe" }).click();
      await page.getByRole("menuitem", { name: "Zusammenführen mit …" }).click();
      const picker = page.getByRole("dialog", { name: "Zusammenführen mit …" });
      await expect(picker.getByRole("button", { name: /^Neuen Router bestellen/ })).toBeVisible();
      await take("Zusammenführen mit");
      await picker.getByRole("button", { name: /^Neuen Router bestellen/ }).click();
      const merge = page.getByRole("dialog", { name: "Zusammenführen" });
      await expect(merge.getByRole("textbox", { name: "Titel" })).toBeVisible();
      await take("Vorschau Zusammenführen");
      await merge.getByRole("button", { name: "Abbrechen" }).click();

      // Aufgaben aus Text oder Bild.
      await page.goto("/inbox");
      await page.getByRole("button", { name: CAPTURE }).click();
      const capture = page.getByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
      await take("Aufgaben aus Text oder Bild");
      await capture.getByRole("textbox", { name: "Text" }).fill("Bitte das Angebot schicken.");
      await capture.getByRole("button", { name: "Aufgaben erkennen" }).click();
      await expect(capture.getByRole("textbox", { name: "Titel von Aufgabe 1" })).toBeVisible();
      await take("Aufgaben aus Text, Vorschlag");
      await page.keyboard.press("Escape");

      // The day plan with its speech bubble.
      await page.goto("/my-day");
      await page.getByRole("button", { name: "Tagesplan vorschlagen" }).click();
      await expect(
        page.getByText("Der Vorschlag ist fertig. Wähle, was du übernimmst."),
      ).toBeAttached();
      await take("Tagesplan");

      // Übergabe.
      await page.getByRole("button", { name: "Menü von Ida Ordnung" }).click();
      await take("Menü des Benutzers");
      await page.getByRole("menuitem", { name: "Übergabe" }).click();
      const handover = page.getByRole("dialog", { name: "Übergabe" });
      await take("Übergabe");
      await choose(handover.getByRole("combobox", { name: "An wen" }), MEMBER.name);
      await handover.getByRole("button", { name: "Bericht erstellen" }).click();
      await expect(handover.getByRole("textbox", { name: "Zusammenfassung" })).toBeVisible();
      await take("Übergabe, Bericht");
      await page.keyboard.press("Escape");

      // The new sections of the settings.
      for (const path of ["/settings/appearance", "/settings/work"]) {
        await page.goto(path);
        await expect(page.locator("header h1")).toBeVisible();
        await take(path);
      }
      // The type scale of design guide: with the task title (22 px) and the clock of the
      // focus tunnel (88 px), and the heading of an empty state (16 px).
      checkInventory(all, ["11px", "12px", "13px", "14px", "16px", "20px", "22px", "24px", "88px"]);
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
      await context.close();
    }
  });
});

test.describe("Aufgaben aus Text oder Bild (K12, K13)", () => {
  test("a text becomes tasks in the inbox, as they were edited, only when asked", async ({
    browser,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const { context, api, inboxId, page } = await freshAccount(browser, baseURL ?? "");
    try {
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      await page.goto("/inbox");
      await page.getByRole("button", { name: CAPTURE }).click();
      const dialog = page.getByRole("dialog", { name: "Aufgaben aus Text oder Bild" });
      await dialog
        .getByRole("textbox", { name: "Text" })
        .fill("Herr Berger braucht ein Angebot für die Firewall. Der Drucker im 2. Stock spinnt.");
      // Pictures are not allowed: no way to give one.
      await expect(dialog.getByRole("button", { name: "Bild wählen" })).toHaveCount(0);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      await dialog.getByRole("button", { name: "Aufgaben erkennen" }).click();
      await expect(
        dialog.getByText("3 Aufgaben gefunden. Sie kommen nach „Meine Aufgaben“."),
      ).toBeVisible();
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      await dialog.getByRole("textbox", { name: "Titel von Aufgabe 2" }).fill("Drucker 2. Stock");
      await dialog.getByRole("checkbox", { name: "Aufgabe 3 anlegen" }).uncheck();
      await dialog.getByRole("button", { name: "2 Aufgaben anlegen" }).click();
      await expect(dialog.getByText("2 Aufgaben in „Meine Aufgaben“ angelegt.")).toBeVisible();
      await expect
        .poll(async () => {
          const board = (await (await api.get(`/api/projects/${inboxId}/board`)).json()) as {
            tasks: { title: string; priority: string }[];
          };
          return board.tasks.map((task) => `${task.title} ${task.priority}`).sort();
        })
        .toEqual(["Angebot für neue Firewall schicken HIGH", "Drucker 2. Stock NONE"]);
      await dialog.getByRole("button", { name: "Schließen" }).first().click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("button", { name: CAPTURE })).toBeFocused();
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
      await context.close();
    }
  });
});

test.describe("KI für ein bestehendes Projekt (V67, K18, K19) und in der Aufgabe (V69, V70)", () => {
  test("more tasks and the state of the project from the board, on a desktop and on a phone", async ({
    browser,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const { context, api, page } = await freshAccount(browser, baseURL ?? "");
    const { id } = (await (
      await api.post("/api/projects", { data: { name: "Umzug", visibility: "PRIVATE" } })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title: "Leitung bestellen" } })
    ).json()) as { id: string };
    const titles = async () => {
      const board = (await (await api.get(`/api/projects/${id}/board`)).json()) as {
        tasks: { title: string }[];
      };
      return board.tasks.map((task) => task.title).sort();
    };
    const fits = async () => {
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    };
    try {
      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      await page.goto(`/projects/${id}`);
      const button = page.getByRole("button", { name: "KI", exact: true });
      await button.click();
      const dialog = page.getByRole("dialog", { name: "KI für dieses Projekt" });
      await fits();
      await dialog.getByRole("button", { name: "Aufgaben vorschlagen" }).click();
      await expect(dialog.getByRole("textbox", { name: "Titel von Aufgabe 2" })).toBeVisible();
      await fits();
      // A suggestion changes nothing by itself (K5).
      expect(await titles()).toEqual(["Leitung bestellen"]);
      await dialog.getByRole("textbox", { name: "Titel von Aufgabe 2" }).fill("Pläne übergeben");
      await dialog.getByRole("button", { name: "2 Aufgaben anlegen" }).click();
      await expect
        .poll(titles)
        .toEqual(["Abnahme mit dem Kunden vereinbaren", "Leitung bestellen", "Pläne übergeben"]);
      // The X closes the window like Escape, and the focus goes back to the button (V73).
      await dialog.getByRole("button", { name: "Schließen" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(button).toBeFocused();
      await expect(page.getByRole("article", { name: "Pläne übergeben" })).toBeVisible();

      // On a phone the button stands in the row below the title.
      await page.setViewportSize({ width: 390, height: 844 });
      await button.click();
      await dialog.getByText("Stand", { exact: true }).click();
      await dialog.getByRole("button", { name: "Stand beschreiben" }).click();
      await expect(dialog.getByText(/^Das Projekt läuft\./)).toBeVisible();
      await fits();
      // Below the report there is a button "Schließen" too; the X is the last one.
      await dialog.getByRole("button", { name: "Schließen" }).last().click();
      await expect(dialog).toHaveCount(0);

      // In the task: "KI" beside the description, and the steps at the checklist.
      await page.goto(`/tasks/${taskId}`);
      await expect(page.getByRole("button", { name: "KI", exact: true })).toBeInViewport();
      const list = page.getByRole("region", { name: "Unteraufgaben", exact: true });
      await list.getByRole("button", { name: "In Schritte zerlegen" }).click();
      await expect(list.getByRole("button", { name: /Schritte übernehmen$/ })).toBeVisible();
      await fits();
      await list.getByRole("button", { name: /Schritte übernehmen$/ }).click();
      await expect(list.getByText("Die Schritte stehen jetzt in der Checkliste.")).toBeVisible();
      await expect(list.getByRole("listitem").first()).toBeVisible();
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
      await context.close();
    }
  });
});

test.describe("the AI on Mein Tag (K4, K5, K8)", () => {
  test("Tagesplan: a suggestion for today that is taken over in parts", async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    try {
      // Today's list starts empty, so that the plan decides what stands on it.
      const before = (await (await account.api.get("/api/my-day")).json()) as {
        tasks: { id: string }[];
      };
      for (const entry of before.tasks) await account.api.delete(`/api/my-day/${entry.id}`);
      // Three tasks that are long overdue: the first ones the AI is given, in this order.
      const tag = `${Date.now()}`;
      const { id: projectId } = (await (
        await account.api.post("/api/projects", {
          data: { name: `Plan ${tag}`, visibility: "PRIVATE" },
        })
      ).json()) as { id: string };
      for (const [index, title] of ["Angebot", "Router", "Rechnung"].entries()) {
        const created = await account.api.post(`/api/projects/${projectId}/tasks`, {
          data: { title: `${title} ${tag}`, due: { date: `2001-01-0${index + 1}` } },
        });
        expect(created.status()).toBe(201);
      }

      // While the AI is off there is no AI button on the page.
      await page.goto("/my-day");
      await expect(page.getByRole("region", { name: "Heute", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Tagesplan vorschlagen" })).toHaveCount(0);

      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      await page.reload();
      const start = page.getByRole("button", { name: "Tagesplan vorschlagen" });
      // The button says where the text goes (K8).
      await expect(start).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);

      // The stand-in for the model puts the second task first, then the first, then the third.
      await start.click();
      const plan = page.getByRole("region", { name: "Vorschlag der KI für heute" });
      await expect(plan.getByRole("checkbox")).toHaveCount(3);
      await expect(plan.getByRole("checkbox").nth(0)).toHaveAccessibleName(`1. Router ${tag}`);
      await expect(plan.getByRole("checkbox").nth(1)).toHaveAccessibleName(`2. Angebot ${tag}`);
      await expect(plan.getByRole("checkbox").nth(2)).toHaveAccessibleName(`3. Rechnung ${tag}`);
      await expect(plan.getByRole("checkbox").nth(0)).toHaveAccessibleDescription(
        "Ist am dringendsten und schnell erledigt.",
      );
      await expect(plan.getByRole("listitem").nth(0)).toContainText(`Plan ${tag}`);
      await expect(plan.getByRole("button", { name: "Übernehmen" })).toHaveAccessibleDescription(
        /^3 Aufgaben kommen in dieser Reihenfolge an den Anfang von „Mein Tag“\./,
      );
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      if (process.env["SHOTS"])
        await page.screenshot({ path: `${process.env["SHOTS"]}/day-plan.png` });
      // The same on a phone.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(plan.getByRole("checkbox")).toHaveCount(3);
      if (process.env["SHOTS"]) {
        await page.screenshot({ path: `${process.env["SHOTS"]}/day-plan-phone.png` });
      }
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      expect(await tooSmallTargets(page)).toEqual([]);
      await expectNoAccessibilityViolations(page);
      await page.setViewportSize({ width: 1280, height: 800 });

      // Nothing was changed by the AI itself (K5): the list is still empty.
      const today = page.getByRole("region", { name: "Heute", exact: true });
      await expect(today.getByRole("listitem")).toHaveCount(0);

      // The second task is left out; the others are taken over in the order of the plan.
      await plan.getByRole("checkbox", { name: `2. Angebot ${tag}` }).uncheck();
      await plan.getByRole("button", { name: "Übernehmen" }).click();
      await expect(page.getByText("Der Tagesplan wurde übernommen.")).toBeVisible();
      await expect(plan).toHaveCount(0);
      await expect(start).toBeFocused();
      await expect(today.getByRole("listitem")).toHaveCount(2);
      await expect(today.getByRole("listitem").nth(0)).toContainText(`Router ${tag}`);
      await expect(today.getByRole("listitem").nth(1)).toContainText(`Rechnung ${tag}`);
      // Still there after a reload: it was saved, not only shown.
      await page.reload();
      await expect(today.getByRole("listitem")).toHaveCount(2);
      await expect(today.getByRole("listitem").nth(0)).toContainText(`Router ${tag}`);
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
    }
  });
});

test.describe("the AI on the page Neues Projekt (K2, K5, K8)", () => {
  test("Projekt erzeugen: a draft that is edited and becomes a project with a board", async ({
    page,
    playwright,
    baseURL,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes the settings of the installation");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    const admin = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
    });
    expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    try {
      // While the AI is off the page offers no draft.
      await page.goto("/projects/new");
      await expect(page.getByLabel("Name des Projekts")).toBeVisible();
      await expect(page.getByRole("region", { name: "Mit KI entwerfen" })).toHaveCount(0);
      // Without usable AI there is no way "Mit KI" either (V17); the example template
      // "Neuer Kunde" (E2) still offers "Aus Vorlage".
      const way = page.getByRole("radiogroup", { name: "Wie das Projekt entsteht" });
      await expect(way.getByRole("radio", { name: "Mit KI" })).toHaveCount(0);
      await expect(way.getByRole("radio", { name: "Aus Vorlage" })).toHaveCount(1);

      expect((await admin.put("/api/ai/settings/key", { data: { apiKey: KEY } })).status()).toBe(
        200,
      );
      expect((await admin.put("/api/ai/settings", { data: { enabled: true } })).status()).toBe(200);
      await page.reload();
      // One form at a time (V17): by hand first, the form of the AI after choosing "Mit KI".
      await expect(way.getByRole("radio", { name: "Von Hand" })).toBeChecked();
      await expect(page.getByLabel("Name des Projekts")).toBeVisible();
      await expect(page.getByLabel("Worum geht es?")).toBeHidden();
      await way.getByRole("radio", { name: "Mit KI" }).check();
      await expect(page.getByLabel("Name des Projekts")).toBeHidden();
      const visibleLabels = () =>
        page
          .locator("main legend, main .field-label")
          .evaluateAll((nodes) =>
            nodes
              .filter((node) => node.closest("[hidden]") === null)
              .map((node) => node.textContent),
          );
      const once = (labels: (string | null)[]) =>
        labels.filter((label, place) => labels.indexOf(label) !== place);
      expect(once(await visibleLabels())).toEqual([]);
      const ai = page.getByRole("region", { name: "Mit KI entwerfen" });
      const start = ai.getByRole("button", { name: "Entwurf erzeugen" });
      // The button says where the text goes (K8).
      await expect(start).toHaveAccessibleDescription("Sendet den Text an Anthropic.");
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);

      await ai
        .getByLabel("Worum geht es?")
        .fill("Die Kanzlei zieht im Jänner um. Netz, Telefon und Drucker müssen mit.");
      await start.click();
      const draft = ai.getByRole("region", { name: "Entwurf der KI" });
      // The stand-in for the model answers with a small draft.
      await expect(draft.getByLabel("Name des Projekts")).toHaveValue("Neues Projekt");
      await expect(draft.getByLabel("Titel der Aufgabe 1")).toHaveValue("Auftakt mit dem Kunden");
      await expect(draft.getByLabel("Titel der Aufgabe 2")).toHaveValue("Umsetzung planen");
      await expect(draft.getByLabel("Titel des Meilensteins 1")).toHaveValue("Auftakt erledigt");
      // The draft is the one form on the page: the usual one and the request have stepped
      // aside, and no label stands twice.
      await expect(ai.getByLabel("Worum geht es?")).toBeHidden();
      expect(once(await visibleLabels())).toEqual([]);
      await expect(page.getByRole("button", { name: "Projekt anlegen" })).toHaveCount(1);
      await expect(
        draft.getByRole("button", { name: "Projekt anlegen" }),
      ).toHaveAccessibleDescription(
        "Angelegt wird das Projekt „Neues Projekt“ mit 3 Spalten, 2 Aufgaben und 1 Meilenstein.",
      );
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      if (process.env["SHOTS"]) {
        await page.screenshot({ path: `${process.env["SHOTS"]}/draft.png`, fullPage: true });
      }
      // The same on a phone.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(draft.getByLabel("Titel der Aufgabe 1")).toBeVisible();
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
      expect(await tooSmallTargets(page)).toEqual([]);
      await expectNoAccessibilityViolations(page);
      if (process.env["SHOTS"]) {
        await draft.getByLabel("Titel der Aufgabe 1").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env["SHOTS"]}/draft-phone.png` });
      }
      await page.setViewportSize({ width: 1280, height: 800 });

      // The project gets its name, the second task is left out; then it is created.
      const name = `Entwurf ${Date.now()}`;
      await draft.getByLabel("Name des Projekts").fill(name);
      await draft.getByRole("checkbox", { name: "Aufgabe 2 anlegen" }).uncheck();
      await draft.getByRole("button", { name: "Projekt anlegen" }).click();

      // The new project opens with its board.
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
      const board = page.getByRole("group", { name: "Board" });
      const lane = (title: string) => board.getByRole("region", { name: title, exact: true });
      await expect(board.getByRole("region")).toHaveCount(3);
      await expect(lane("Offen").getByRole("article")).toHaveCount(2);
      await expect(
        lane("Offen").getByRole("article", { name: "Auftakt mit dem Kunden" }),
      ).toBeVisible();
      // The milestone is a task with the label "Meilenstein".
      await expect(
        lane("Offen").getByRole("article", { name: "Auftakt erledigt" }).getByText("Meilenstein"),
      ).toBeVisible();
      await expect(board.getByRole("article", { name: "Umsetzung planen" })).toHaveCount(0);
      await expect(lane("In Arbeit").getByRole("article")).toHaveCount(0);
      await expect(lane("Erledigt").getByRole("article")).toHaveCount(0);
    } finally {
      await admin.delete("/api/ai/settings/key");
      await admin.put("/api/ai/settings", { data: { enabled: false } });
      await admin.dispose();
    }
  });
});

test.describe("Einstellungen → KI: Verbrauch (K7)", () => {
  // Starts signed out and signs in as the seeded admin through the interface.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the admin sees what the calls above have cost, per person and per call", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the calls are made by the desktop tests");
    test.skip(!AI_STAND_IN, NO_STAND_IN);
    await page.goto("/settings/ai");
    await page.getByLabel("E-Mail-Adresse").fill(ADMIN.email);
    await page.getByLabel("Passwort").fill(ADMIN.password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await showTab(page, "Verbrauch");
    const usage = page.getByRole("region", { name: "Verbrauch" });
    await expect(usage.getByLabel("Monat")).toBeVisible();
    // The tests above summed up, worked out, planned a day and drafted a project.
    await expect(usage.getByRole("heading", { name: "Je Benutzer" })).toBeVisible();
    await expect(usage.getByRole("listitem").filter({ hasText: /^Erika Test/ })).toHaveCount(1);
    for (const name of ["Zusammenfassen", "Aufgabe ausarbeiten", "Tagesplan", "Projekt erzeugen"]) {
      await expect(
        usage
          .getByRole("listitem")
          .filter({ hasText: new RegExp(`^${name} · Erika Test`) })
          .first(),
      ).toContainText("Fertig");
    }
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    if (process.env["SHOTS"]) {
      await usage.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env["SHOTS"]}/usage.png` });
    }
    // The same on a phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(usage.getByRole("heading", { name: "Je Benutzer" })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    expect(await tooSmallTargets(page)).toEqual([]);
    await expectNoAccessibilityViolations(page);
    if (process.env["SHOTS"]) {
      await usage.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env["SHOTS"]}/usage-phone.png` });
    }
  });
});

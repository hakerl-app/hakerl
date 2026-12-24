import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Own fields in the settings of a project (A15, plan step 9): a number and a
// choice are made, the choice gets other values, a field is deleted after the question. On
// desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the fields of a project are made, changed and deleted (A15, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    const tag = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Felder ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };

    await page.goto(`/projects/${id}/settings`);
    const section = page.getByRole("region", { name: "Felder" });
    await expect(section.getByRole("heading", { name: "Noch keine Felder" })).toBeVisible();
    await check("Felder, leer");
    await section.getByRole("button", { name: "Feld anlegen" }).click();
    let dialog = page.getByRole("dialog", { name: "Feld anlegen" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Aufwand");
    await choose(dialog.getByRole("combobox", { name: "Art" }), "Zahl");
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(dialog).toBeHidden();

    await section.getByRole("button", { name: "Feld anlegen" }).click();
    dialog = page.getByRole("dialog", { name: "Feld anlegen" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Status beim Kunden");
    await choose(dialog.getByRole("combobox", { name: "Art" }), "Auswahl");
    await dialog.getByRole("textbox", { name: "Werte, je Zeile einer" }).fill("Offen\nZugesagt");
    await check("Feld anlegen, Auswahl");
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(dialog).toBeHidden();
    const list = section.getByRole("list", { name: "Felder" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText("Auswahl: Offen, Zugesagt");
    await check("Felder mit zwei Feldern");

    await section.getByRole("button", { name: "Menü für Status beim Kunden" }).click();
    await page.getByRole("menuitem", { name: "Werte …" }).click();
    const values = page.getByRole("dialog", { name: "Werte von „Status beim Kunden“" });
    await values.getByRole("textbox", { name: "Werte, je Zeile einer" }).fill("Offen\nAbgelehnt");
    await values.getByRole("button", { name: "Speichern" }).click();
    await expect(values).toBeHidden();
    await expect(list).toContainText("Auswahl: Offen, Abgelehnt");

    await section.getByRole("button", { name: "Menü für Aufwand" }).click();
    await page.getByRole("menuitem", { name: "Löschen" }).click();
    const ask = page.getByRole("alertdialog", { name: "„Aufwand“ löschen?" });
    await expect(ask).toContainText("Noch keine Aufgabe hat einen Wert in diesem Feld.");
    await ask.getByRole("button", { name: "Löschen" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    const stored = (await (await account.api.get(`/api/projects/${id}/fields`)).json()) as {
      name: string;
    }[];
    expect(stored.map((field) => field.name)).toEqual(["Status beim Kunden"]);

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/my-day");
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

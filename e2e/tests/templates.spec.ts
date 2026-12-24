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

// Templates (E1, E2) in the browser: a task is kept as a template from its menu, used in
// "Neue Aufgabe", listed and deleted under Einstellungen → Vorlagen; the example template
// "Neuer Kunde" makes a project on "Neues Projekt". On desktop and phone, light and dark:
// nothing beyond the edge, targets of 44 px and contrast (axe); light on desktop also the looks
// of the building blocks (V53). The account is shared by the tests of a worker, so every
// check goes by this test's own names.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`templates are kept, used and deleted (E1, E2, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const tag = `${scheme} ${testInfo.project.name} ${String(Date.now())}`;
    await page.emulateMedia({ colorScheme: scheme });
    const api = account.api;
    const { id: projectId } = (await (
      await api.post("/api/projects", {
        data: { name: `Vorlagenprojekt ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await api.post(`/api/projects/${projectId}/tasks`, {
        data: { title: `Zugang ${tag}`, priority: "HIGH", due: { date: "2030-01-10", time: null } },
      })
    ).json()) as { id: string };
    expect(
      (
        await api.post(`/api/tasks/${taskId}/subtasks`, { data: { title: "Konto anlegen" } })
      ).status(),
    ).toBe(201);

    const all: Inventory[] = [];
    const check = async (where: string, inventory = true) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure && inventory) all.push(await collect(page, where));
    };

    // Kept from the menu of the task, under a name of its own.
    await page.goto(`/tasks/${taskId}`);
    await page.getByRole("button", { name: "Menü der Aufgabe" }).click();
    await page.getByRole("menuitem", { name: "Als Vorlage speichern" }).click();
    const dialog = page.getByRole("dialog", { name: "Als Vorlage speichern" });
    const name = dialog.getByRole("textbox", { name: "Name der Vorlage" });
    await expect(name).toHaveValue(`Zugang ${tag}`);
    await name.fill(`Vorlage ${tag}`);
    await check("Als Vorlage speichern");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog).toHaveCount(0);

    // Used in "Neue Aufgabe": the title comes from the template.
    await page.goto("/inbox");
    if (phone) {
      await page.getByRole("button", { name: "Menü öffnen" }).click();
    }
    await page.getByRole("button", { name: "Neue Aufgabe" }).first().click();
    const quick = page.getByRole("dialog", { name: "Neue Aufgabe" });
    // Without a title and without a template there is nothing to add yet (V1).
    await expect(quick.getByRole("button", { name: "Anlegen" })).toBeDisabled();
    await check("Neue Aufgabe ohne Titel");
    await choose(quick.getByRole("combobox", { name: "Vorlage" }), `Vorlage ${tag}`);
    await check("Neue Aufgabe mit Vorlage");
    await quick.getByRole("button", { name: "Anlegen" }).click();
    await expect(quick.getByText(`In „Meine Aufgaben“ gespeichert: Zugang ${tag}`)).toBeVisible();
    await page.keyboard.press("Escape");

    // Listed under Einstellungen → Vorlagen, with the example template of the team.
    await page.goto("/settings/templates");
    const tasks = page.getByRole("region", { name: "Aufgabenvorlagen" });
    await expect(tasks.getByText(`Vorlage ${tag}`)).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Projektvorlagen" }).getByText("Neuer Kunde"),
    ).toBeVisible();
    await check("Einstellungen, Vorlagen");

    // The example template makes a project, with the days from the start date.
    await page.goto("/projects/new");
    await page.getByRole("radio", { name: "Aus Vorlage" }).click();
    await choose(page.getByRole("combobox", { name: "Vorlage" }), "Neuer Kunde");
    await page.getByRole("textbox", { name: "Name des Projekts" }).last().fill(`Kunde ${tag}`);
    await check("Neues Projekt aus Vorlage");
    await page.getByRole("button", { name: "Aus Vorlage anlegen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: `Kunde ${tag}` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Meilenstein: Abnahme" })).toBeVisible();

    // Deleted after a question.
    await page.goto("/settings/templates");
    await tasks.getByRole("button", { name: `Menü für Vorlage ${tag}` }).click();
    await page.getByRole("menuitem", { name: "Löschen" }).click();
    const question = page.getByRole("alertdialog", { name: `„Vorlage ${tag}“ löschen?` });
    // The question is the known building block of every deletion: checked, not counted. With
    // the AI on (other tests switch it), the task above adds the button "KI" to the looks.
    await check("Vorlage löschen", false);
    await question.getByRole("button", { name: "Löschen" }).click();
    await expect(tasks.getByText(`Vorlage ${tag}`)).toHaveCount(0);

    if (measure) checkInventory(all);
  });
}

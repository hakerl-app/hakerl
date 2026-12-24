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

// Buttons (E4, plan step 4): a button with two steps is made in the settings
// of a project, carried out on a task with one click and taken back with "Rückgängig". On
// desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a button is made, carried out and taken back (E4, ${scheme})`, async ({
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
    const { id: projectId } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Buttons ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title: "Router" } })
    ).json()) as { id: string };

    await page.goto(`/projects/${projectId}/settings`);
    const section = page.getByRole("region", { name: "Buttons" });
    await expect(section.getByRole("heading", { name: "Noch keine Buttons" })).toBeVisible();
    await check("Buttons, leer");
    await section.getByRole("button", { name: "Button anlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Button anlegen" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Dringend erledigen");
    await choose(
      dialog.getByRole("combobox", { name: "Aktion von Schritt 1" }),
      "Priorität setzen",
    );
    await dialog.getByRole("button", { name: "Schritt hinzufügen" }).click();
    await choose(dialog.getByRole("combobox", { name: "Aktion von Schritt 2" }), "Abhaken");
    await check("Button anlegen, zwei Schritte");
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(dialog).toBeHidden();
    const list = section.getByRole("list", { name: "Buttons" });
    await expect(list).toContainText("Priorität Hoch · Abhaken");
    await check("Buttons mit einem Button");

    await page.goto(`/tasks/${taskId}`);
    const row = page.getByRole("group", { name: "Buttons" });
    await expect(row.getByRole("button", { name: "Dringend erledigen" })).toBeVisible();
    await check("Aufgabe mit Buttons");
    await row.getByRole("button", { name: "Dringend erledigen" }).click();
    const notice = page
      .locator("[data-undo]")
      .filter({ hasText: "„Dringend erledigen“ ausgeführt." });
    await expect(notice).toBeVisible();
    await expect
      .poll(async () => {
        const stored = (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
          done: boolean;
          priority: string;
        };
        return [stored.done, stored.priority];
      })
      .toEqual([true, "HIGH"]);
    await notice.getByRole("button", { name: "Rückgängig" }).click();
    await expect
      .poll(async () => {
        const stored = (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
          done: boolean;
          priority: string;
        };
        return [stored.done, stored.priority];
      })
      .toEqual([false, "NONE"]);

    if (measure) checkInventory(all);
  });
}

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { openFilter } from "../support/project-menu.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";
import { unfoldDetails } from "../support/task.js";

// The acceptance of phase 15 (V53, plan step 18). Watching, time and the
// settings of own fields are measured in their own files (watch, time, project-fields). Here:
// own fields in the task, as columns of the table and in the filter (A15), and the row
// "Auch in" with its popup and the sign on the cards (A17). On desktop and phone, light and
// dark; measured once.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the surfaces of own fields and further projects fit and keep their looks (${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(150_000);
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
    const project = async (name: string) =>
      (
        (await (
          await account.api.post("/api/projects", {
            data: { name: `${name} ${tag}`, visibility: "PRIVATE" },
          })
        ).json()) as { id: string }
      ).id;
    const first = await project("Felder");
    const second = await project("Zweites");
    await account.api.post(`/api/projects/${first}/fields`, {
      data: { name: "Status", kind: "CHOICE", options: ["Offen", "Zugesagt"] },
    });
    await account.api.post(`/api/projects/${first}/fields`, {
      data: { name: "Aufwand", kind: "NUMBER" },
    });
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${first}/tasks`, { data: { title: "Router" } })
    ).json()) as { id: string };

    // In the task: the popup of a choice, and the row "Auch in" with its form.
    await page.goto(`/tasks/${taskId}`);
    await unfoldDetails(page);
    await page.getByRole("button", { name: "Status hinzufügen" }).click();
    await expect(page.getByRole("dialog", { name: "Status" })).toBeVisible();
    await check("Eigenes Feld, Auswahl");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Weiteres Projekt hinzufügen" }).click();
    const popup = page.getByRole("dialog", { name: "Auch in" });
    await expect(popup.getByRole("combobox", { name: "Projekt" })).toBeVisible();
    await check("Auch in, leer");
    await page.keyboard.press("Escape");
    await account.api.post(`/api/tasks/${taskId}/projects`, { data: { projectId: second } });
    await page.reload();
    await page.getByRole("button", { name: /^Auch in/ }).click();
    await expect(popup.getByRole("link", { name: `Zweites ${tag}` })).toBeVisible();
    await check("Auch in, mit Projekt");
    await page.keyboard.press("Escape");

    // The board with the sign, the table with the fields, the filter with a choice.
    await page.goto(`/projects/${second}`);
    await expect(page.locator("[data-also-in]")).toBeVisible();
    await check("Board mit Karte aus einem anderen Projekt");
    await page.goto(`/projects/${first}?ansicht=tabelle`);
    await page.getByRole("button", { name: "Spalten", exact: true }).click();
    await expect(page.getByRole("menu").getByText("Eigene Felder")).toBeVisible();
    await check("Spalten mit eigenen Feldern");
    await page.keyboard.press("Escape");
    const filters = await openFilter(page);
    await filters.getByRole("combobox", { name: "Status" }).click();
    await expect(page.getByRole("listbox", { name: "Status" })).toBeVisible();
    await check("Filter mit eigenem Feld");
    await page.keyboard.press("Escape");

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

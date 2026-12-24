import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The acceptance of phase 11 for the new surfaces: the timeline, the task view with start,
// progress, milestone and dependencies, and the dialog "Abhängigkeit hinzufügen". On desktop
// and phone, light and dark: nothing beyond the edge, targets of 44 px and contrast (axe);
// light on desktop also the looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the planning of phase 11 fits, can be reached and keeps its looks (${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const api = account.api;
    const { id } = (await (
      await api.post("/api/projects", {
        data: {
          name: `Planung ${scheme} ${testInfo.project.name} ${String(Date.now())}`,
          visibility: "PRIVATE",
        },
      })
    ).json()) as { id: string };
    const make = async (data: object) =>
      ((await (await api.post(`/api/projects/${id}/tasks`, { data })).json()) as { id: string }).id;
    const konzept = await make({
      title: "Konzept",
      start: "2030-01-02",
      due: { date: "2030-01-08", time: null },
    });
    const umsetzung = await make({
      title: "Umsetzung mit einem langen Titel, der in der Zeitleiste gekürzt wird",
      start: "2030-01-07",
      due: { date: "2030-01-20", time: null },
    });
    await make({ title: "Livegang", due: { date: "2030-01-24", time: null }, milestone: true });
    await make({ title: "Altlast", due: { date: "2020-03-01", time: null } });
    expect((await api.patch(`/api/tasks/${umsetzung}`, { data: { progress: 40 } })).status()).toBe(
      200,
    );
    expect(
      (
        await api.post(`/api/tasks/${umsetzung}/relations`, {
          data: { kind: "WAITS_FOR", taskId: konzept },
        })
      ).status(),
    ).toBe(201);

    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    await page.goto(`/projects/${id}?ansicht=kalender&zeitleiste=2030-01`);
    await expect(page.getByRole("region", { name: "Januar 2030" })).toBeVisible();
    await check("Zeitleiste");

    await page.goto(`/tasks/${umsetzung}`);
    await expect(page.getByRole("list", { name: "Abhängigkeiten" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Fortschritt" })).toHaveText(/40 %/);
    await check("Aufgabe mit Start, Fortschritt und Abhängigkeit");

    await page.getByRole("button", { name: "Abhängigkeit hinzufügen" }).click();
    await expect(page.getByRole("dialog", { name: "Abhängigkeit hinzufügen" })).toBeVisible();
    await check("Abhängigkeit hinzufügen");
    await page.keyboard.press("Escape");

    await page.goto(`/projects/${id}`);
    await expect(page.getByRole("link", { name: "Meilenstein: Livegang" })).toBeVisible();
    await check("Board mit Meilenstein und „Wartet auf“");

    // A page with a switched-off button ("Hinzufügen" before a choice): the inventory checks
    // that such a button has one look (V1).
    await page.goto(`/projects/${id}/settings`);
    await expect(page.getByRole("button", { name: "Hinzufügen" }).first()).toBeDisabled();
    await check("Einstellungen des Projekts");

    if (measure) checkInventory(all);
  });
}

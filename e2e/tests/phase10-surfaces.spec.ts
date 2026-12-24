import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The acceptance of phase 10 for the new surfaces: the table, the calendar by month and by
// week, the board in lanes, the overview of a project and the settings of a subproject with
// "Übergeordnetes Projekt". On desktop and phone, light and dark: nothing beyond the edge,
// targets of 44 px and contrast (axe); light on desktop also the looks of the building blocks
// (V53), which are named after the tokens of the light mode.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the views of phase 10 fit, can be reached and keep their looks (${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const api = account.api;
    const me = ((await (await api.get("/api/auth/me")).json()) as { id: string }).id;
    const stamp = `${scheme} ${testInfo.project.name} ${String(Date.now())}`;

    // A project with a parent, and tasks for every view: a day, a time, a person, overdue,
    // done and without a due date.
    const make = async (name: string) =>
      (
        (await (
          await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
        ).json()) as { id: string }
      ).id;
    const parent = await make(`Kunde ${stamp}`);
    const id = await make(`Ansichten ${stamp}`);
    expect((await api.patch(`/api/projects/${id}`, { data: { parentId: parent } })).status()).toBe(
      200,
    );
    for (const [title, extra] of [
      ["Vertrag prüfen", { due: { date: "2030-01-15", time: null }, priority: "HIGH" }],
      [
        "Termin beim Kunden mit einem langen Titel, der umbricht",
        { due: { date: "2030-01-29", time: "09:30" }, assigneeIds: [me] },
      ],
      ["Rechnung offen", { due: { date: "2020-03-01", time: null }, assigneeIds: [me] }],
      ["Ohne Termin", { priority: "LOW" }],
      ["Erledigt", { done: true }],
    ] as const) {
      const task = (await (
        await api.post(`/api/projects/${id}/tasks`, { data: { title } })
      ).json()) as { id: string };
      expect((await api.patch(`/api/tasks/${task.id}`, { data: extra })).status()).toBe(200);
    }

    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    await page.goto(`/projects/${id}?ansicht=tabelle`);
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("row")).toHaveCount(6);
    await check("Tabelle");

    await page.goto(`/projects/${id}?ansicht=kalender&monat=2030-01`);
    await expect(page.getByRole("heading", { name: "Januar 2030" })).toBeVisible();
    await check("Kalender, Monat");

    await page.goto(`/projects/${id}?ansicht=kalender&woche=2030-01-28`);
    await expect(page.getByRole("link", { name: /Termin beim Kunden/ }).first()).toBeVisible();
    await check("Kalender, Woche");

    await page.goto(`/projects/${id}?gruppe=priority`);
    await expect(page.getByRole("region", { name: /Hoch/ }).first()).toBeVisible();
    await check("Board in Bahnen");

    await page.goto(`/projects/${id}/overview`);
    await expect(page.getByRole("region", { name: "Je Person" })).toBeVisible();
    await page
      .getByRole("region", { name: "Je Spalte" })
      .getByRole("button", { name: "Zahlen als Tabelle" })
      .click();
    await check("Übersicht");

    await page.goto(`/projects/${parent}/overview`);
    await expect(page.getByRole("region", { name: "Unterprojekte" })).toBeVisible();
    await check("Übersicht mit Unterprojekten");

    await page.goto(`/projects/${id}/settings`);
    await expect(page.getByRole("combobox", { name: "Übergeordnetes Projekt" })).toBeVisible();
    await check("Einstellungen, Übergeordnetes Projekt");

    if (measure) checkInventory(all);
  });
}

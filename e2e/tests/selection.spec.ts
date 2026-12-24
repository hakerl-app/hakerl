import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Choosing many tasks at once (G4) in the browser, by keyboard: "Auswählen", Space on a box,
// Ctrl+A for every row, one change from the bar, "Rückgängig" for all, "Fertig". On desktop
// and phone, light and dark: nothing beyond the edge, targets of 44 px and contrast (axe);
// light on desktop also the looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`many tasks are chosen and changed together, and taken back (G4, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    const tag = `${scheme} ${testInfo.project.name} ${String(Date.now())}`;
    await page.emulateMedia({ colorScheme: scheme });
    const api = account.api;
    const { id } = (await (
      await api.post("/api/projects", {
        data: { name: `Auswahl ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    const titles = ["Router tauschen", "Switch prüfen", "Lizenzen zählen"];
    for (const title of titles) {
      expect((await api.post(`/api/projects/${id}/tasks`, { data: { title } })).status()).toBe(201);
    }
    const priorities = async () =>
      (
        (await (await api.get(`/api/projects/${id}/board`)).json()) as {
          tasks: { title: string; priority: string }[];
        }
      ).tasks.map((task) => task.priority);

    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    await page.goto(`/projects/${id}?ansicht=liste`);
    await expect(page.getByText("Router tauschen")).toBeVisible();
    await page.getByRole("button", { name: "Auswählen" }).click();
    const bar = page.getByRole("region", { name: "Auswahl" });
    await expect(bar.getByText("0 ausgewählt")).toBeVisible();
    // Nothing is ticked yet: every change of the bar is switched off (V1).
    await expect(bar.getByRole("button", { name: /^Priorität/ })).toBeDisabled();
    await check("Auswahl ohne Aufgabe");

    // By keyboard: Space ticks a box, Ctrl+A ticks every row.
    const first = page.getByRole("checkbox", { name: "„Router tauschen“ auswählen" });
    await first.focus();
    await page.keyboard.press("Space");
    await expect(bar.getByText("1 ausgewählt")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+a");
    await expect(bar.getByText("3 ausgewählt")).toBeVisible();
    await check("Auswahl mit drei Aufgaben");

    // One change for all three, then "Rückgängig" for all of them.
    await bar.getByRole("button", { name: /^Priorität/ }).click();
    await page.getByRole("menuitem", { name: "Hoch" }).click();
    await expect(page.getByText("3 Aufgaben geändert.")).toBeVisible();
    await expect.poll(priorities).toEqual(["HIGH", "HIGH", "HIGH"]);
    await check("Auswahl mit dem Hinweis „Rückgängig“");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect.poll(priorities).toEqual(["NONE", "NONE", "NONE"]);

    // "Fertig" ends choosing.
    await bar.getByRole("button", { name: "Fertig" }).click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /auswählen$/ })).toHaveCount(0);

    if (measure) checkInventory(all);
  });
}

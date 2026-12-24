import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The history of a task (A12) in the browser: "Verlauf anzeigen" in the foot of the task
// shows what happened, newest first, in sentences. On desktop and phone, light and dark:
// nothing beyond the edge, targets of 44 px and contrast (axe); light on desktop also the
// looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the history says who changed what, newest first (A12, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const api = account.api;
    const { id: projectId } = (await (
      await api.post("/api/projects", {
        data: {
          name: `Verlauf ${scheme} ${testInfo.project.name} ${String(Date.now())}`,
          visibility: "PRIVATE",
        },
      })
    ).json()) as { id: string };
    const { id } = (await (
      await api.post(`/api/projects/${projectId}/tasks`, { data: { title: "Router tauschen" } })
    ).json()) as { id: string };
    for (const changes of [
      { priority: "HIGH" },
      { description: "Etwas Geheimes" },
      { due: { date: "2030-01-10", time: null } },
    ]) {
      expect((await api.patch(`/api/tasks/${id}`, { data: changes })).status()).toBe(200);
    }

    await page.goto(`/tasks/${id}`);
    const show = page.getByRole("button", { name: "Verlauf anzeigen" });
    await show.scrollIntoViewIfNeeded();
    await show.click();
    const list = page.getByRole("list", { name: "Verlauf" });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(list.getByRole("listitem").first()).toContainText("hat die Fälligkeit auf");
    await expect(list.getByRole("listitem").last()).toContainText("hat die Aufgabe angelegt.");
    await expect(list).not.toContainText("Etwas Geheimes");
    await expect(page.getByRole("button", { name: "Verlauf ausblenden" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    await settle(page);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    if (measure) {
      const all: Inventory[] = [await collect(page, "Aufgabe mit Verlauf")];
      // A page with a switched-off button, for the one look of it (V1).
      await page.goto(`/projects/${projectId}/settings`);
      await expect(page.getByRole("button", { name: "Hinzufügen" }).first()).toBeDisabled();
      await settle(page);
      all.push(await collect(page, "Einstellungen des Projekts"));
      checkInventory(all);
    }
  });
}

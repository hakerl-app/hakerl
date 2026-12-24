import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";
import { unfoldDetails } from "../support/task.js";

// The time of a task (A16, plan step 5): the row "Zeit", the estimate in
// words, time logged for today, and an own entry deleted with „Rückgängig“. On desktop and
// phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the time of a task is estimated, logged and taken back (A16, ${scheme})`, async ({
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
        data: { name: `Zeit ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, {
        data: { title: `Router ${tag}` },
      })
    ).json()) as { id: string };

    await page.goto(`/tasks/${taskId}`);
    await unfoldDetails(page);
    await page.getByRole("button", { name: "Zeit hinzufügen" }).click();
    const popup = page.getByRole("dialog", { name: "Zeit" });
    await expect(popup.getByRole("textbox", { name: "Schätzung" })).toBeVisible();
    await check("Zeit, leer");
    await popup.getByRole("textbox", { name: "Schätzung" }).fill("1,5");
    // A plain number means hours (V75), and the field says so at once.
    await expect(popup.getByText("Das sind 1 Std. 30 Min.")).toBeVisible();
    await popup.getByRole("button", { name: "Speichern" }).click();
    // The first value makes the row: the popup closes, the focus is on the row.
    const row = page.locator('[data-detail="time"]');
    await expect(popup).toBeHidden();
    await expect(row.getByRole("button")).toBeFocused();
    await expect(row).toContainText("Geschätzt 1 Std. 30 Min.");
    await row.getByRole("button").click();
    await popup.getByRole("textbox", { name: "Dauer" }).fill("45 min");
    await popup.getByRole("textbox", { name: "Notiz" }).fill("Vorbereitung");
    await popup.getByRole("button", { name: "Erfassen" }).click();
    const list = popup.getByRole("list", { name: "Erfasste Zeit" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText("45 Min.");
    await expect(list).toContainText("Vorbereitung");
    await check("Zeit mit Eintrag");
    await page.keyboard.press("Escape");
    await expect(row).toContainText("Geschätzt 1 Std. 30 Min. · Erfasst 45 Min.");
    await check("Aufgabe mit Zeit");

    // The own entry is deleted, and „Rückgängig“ brings it back.
    await row.getByRole("button").click();
    await popup.getByRole("button", { name: /^Löschen: 45 Min\. am / }).click();
    await expect(popup.getByText("Noch keine Zeit erfasst.")).toBeVisible();
    // The notice waits outside the popup (on a phone behind the sheet): closed, it is reached.
    await page.keyboard.press("Escape");
    await expect(row).toContainText("Geschätzt 1 Std. 30 Min.");
    await expect(row).not.toContainText("Erfasst");
    await page.getByRole("button", { name: "Rückgängig" }).click();
    await expect(row).toContainText("Erfasst 45 Min.");
    const stored = (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
      estimateMinutes: number;
      loggedMinutes: number;
    };
    expect(stored).toMatchObject({ estimateMinutes: 90, loggedMinutes: 45 });

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.keyboard.press("Escape");
      await page.goto("/my-day");
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

test("the table shows estimate and time spent, and adds them up (A16)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${String(Date.now())}`;
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Summe ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  for (const [title, estimate, logged] of [
    ["Akku", 90, 45],
    ["Zaun", 30, 0],
  ] as const) {
    const { id } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, {
        data: { title, estimateMinutes: estimate },
      })
    ).json()) as { id: string };
    if (logged > 0) {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(
        new Date(),
      );
      await account.api.post(`/api/tasks/${id}/time`, { data: { minutes: logged, day } });
    }
  }
  await page.goto(`/projects/${projectId}?ansicht=tabelle`);
  await page.getByRole("button", { name: "Spalten" }).click();
  const menu = page.getByRole("menu", { name: "Spalten" });
  await menu.getByRole("menuitemcheckbox", { name: "Schätzung" }).click();
  await menu.getByRole("menuitemcheckbox", { name: "Erfasst" }).click();
  await page.keyboard.press("Escape");
  const table = page.getByRole("table");
  await expect(table.getByRole("row", { name: /^Summe/ })).toContainText("2 Std.");
  await expect(table.getByRole("row", { name: /^Summe/ })).toContainText("45 Min.");
  await expectNoAccessibilityViolations(page);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

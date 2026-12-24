import type { Locator, Page } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// V54 in the browser, at 390 px: the rows of "Mein Tag" and of the inbox have the check on
// the left and one menu on the right. The titles stand whole, in up to two lines; everything
// that stood in the row is in the menu, with 44 px to touch.

const TITLES = ["Neuen Mitarbeiter anlegen", "Rückruf Steuerberatung wegen Jahresabschluss"];

/** True when no title of these rows is cut short. */
async function wholeTitles(rows: Locator): Promise<boolean[]> {
  return rows.evaluateAll((items) =>
    items.map((item) => {
      const title = item.querySelector<HTMLElement>("a span span:not(.sr-only)");
      return title ? title.scrollHeight <= title.clientHeight + 1 : false;
    }),
  );
}

async function onlyTheMenu(page: Page, rows: Locator) {
  for (const row of await rows.all()) {
    await expect(row.getByRole("button")).toHaveCount(1);
    await expect(row.getByRole("button")).toHaveAccessibleName(/^Menü der Aufgabe: /);
  }
  expect(await tooSmallTargets(page)).toEqual([]);
}

test("rows on a phone: whole titles, one menu, and everything in it (V54)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "rows of a phone");
  const inbox = ((await (await account.api.get("/api/inbox")).json()) as { id: string }).id;
  for (const title of TITLES) {
    const task = (await (
      await account.api.post(`/api/projects/${inbox}/tasks`, { data: { title } })
    ).json()) as { id: string };
    expect((await account.api.post("/api/my-day", { data: { taskId: task.id } })).ok()).toBe(true);
  }

  await page.goto("/my-day");
  const today = page.getByRole("region", { name: "Heute" }).getByRole("listitem");
  await expect(today).toHaveCount(2);
  expect(await wholeTitles(today)).toEqual([true, true]);
  await onlyTheMenu(page, today);
  await today
    .first()
    .getByRole("button", { name: /^Menü der Aufgabe/ })
    .click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Heute fällig",
    "Morgen fällig",
    "Schnell ändern",
    "Als wichtig markieren",
    "Nach unten",
    "Aus „Mein Tag“ entfernen",
  ]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await menu.getByRole("menuitem", { name: "Als wichtig markieren" }).click();
  await expect(today.first().getByText("Wichtig", { exact: true })).toBeAttached();

  await page.goto("/inbox");
  const rows = page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: /Neuen|Rückruf/ });
  await expect(rows).toHaveCount(2);
  expect(await wholeTitles(rows)).toEqual([true, true]);
  await onlyTheMenu(page, rows);
  await rows
    .last()
    .getByRole("button", { name: /^Menü der Aufgabe/ })
    .click();
  await expect(menu.getByRole("menuitem", { name: "Verschieben" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

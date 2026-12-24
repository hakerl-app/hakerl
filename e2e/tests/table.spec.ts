import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { chooseView } from "../support/project-menu.js";

// C6 in the browser: the table of a project on the data of the board. It sorts by a click on
// the head of a column, keeps the sorting in the address, shows and hides columns, and opens
// a task from its title. On a phone the table rolls by itself, never the page.

async function makeProject(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  for (const [title, extra] of [
    ["Bravo Bericht", { priority: "LOW", due: { date: "2030-01-20", time: null } }],
    ["Alpha Angebot", { priority: "HIGH" }],
    ["Charlie Check", { due: { date: "2030-01-10", time: "09:30" } }],
  ] as const) {
    const task = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title } })
    ).json()) as { id: string };
    expect((await api.patch(`/api/tasks/${task.id}`, { data: extra })).status()).toBe(200);
  }
  return id;
}

test("the table sorts, shows and hides columns, and opens a task (C6)", async ({
  page,
  account,
}, testInfo) => {
  const id = await makeProject(account.api, `Tabelle ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();
  await chooseView(page, "Tabelle");
  await expect(page).toHaveURL(/[?&]ansicht=tabelle/);
  const table = page.getByRole("table");
  const titles = table.getByRole("rowheader");
  await expect(titles).toHaveText(["Bravo Bericht", "Alpha Angebot", "Charlie Check"]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBe(0);

  // Sorted by the due date: the earliest first, without a date last; it survives a reload.
  const due = table.getByRole("columnheader", { name: /^Fälligkeit/ });
  await due.getByRole("button").click();
  await expect(due).toHaveAttribute("aria-sort", "ascending");
  await expect(titles).toHaveText(["Charlie Check", "Bravo Bericht", "Alpha Angebot"]);
  await page.reload();
  await expect(titles).toHaveText(["Charlie Check", "Bravo Bericht", "Alpha Angebot"]);
  // The priority, highest first.
  const priority = table.getByRole("columnheader", { name: /^Priorität/ });
  await priority.getByRole("button").click();
  await priority.getByRole("button").click();
  await expect(priority).toHaveAttribute("aria-sort", "descending");
  await expect(titles).toHaveText(["Alpha Angebot", "Bravo Bericht", "Charlie Check"]);

  // A column goes, another comes; the choice stays after a reload.
  await page.getByRole("button", { name: "Spalten", exact: true }).click();
  const menu = page.getByRole("menu");
  await menu.getByRole("menuitemcheckbox", { name: "Zuständig" }).click();
  await menu.getByRole("menuitemcheckbox", { name: "Kunde" }).click();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(table.getByRole("columnheader", { name: /^Zuständig/ })).toHaveCount(0);
  await expect(table.getByRole("columnheader", { name: /^Kunde/ })).toBeVisible();
  await page.reload();
  await expect(table.getByRole("columnheader", { name: /^Kunde/ })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: /^Zuständig/ })).toHaveCount(0);

  // The arrow keys go from title to title; Enter opens the task over the table.
  await table.getByRole("link", { name: "Alpha Angebot" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(table.getByRole("link", { name: "Bravo Bericht" })).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Bravo Bericht" });
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(table.getByRole("link", { name: "Bravo Bericht" })).toBeFocused();

  // Checked off in the table: struck through, and the board knows it.
  await table.getByRole("checkbox", { name: "Erledigt: Charlie Check" }).click();
  await expect(table.getByRole("checkbox", { name: "Erledigt: Charlie Check" })).toBeChecked();
  await chooseView(page, "Board");
  await expect(page.getByRole("checkbox", { name: "Erledigt: Charlie Check" })).toBeChecked();
});

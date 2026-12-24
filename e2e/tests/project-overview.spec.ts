import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { openProjectMenu } from "../support/project-menu.js";

// C10 in the browser: the overview of a project counts the tasks of the board, per person and
// per column, as bars with words and a table, and leads to the board with a filter.

async function makeProject(api: APIRequestContext, name: string, me: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  for (const [title, extra] of [
    ["Überfällig", { due: { date: "2020-03-01", time: null }, assigneeIds: [me] }],
    ["Offen", { assigneeIds: [me] }],
    ["Niemand", {}],
    ["Fertig", { done: true }],
  ] as const) {
    const task = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title } })
    ).json()) as { id: string };
    if (Object.keys(extra).length > 0) {
      expect((await api.patch(`/api/tasks/${task.id}`, { data: extra })).status()).toBe(200);
    }
  }
  return id;
}

test("the overview counts the board, per person and column, and leads to a filter (C10)", async ({
  page,
  account,
}, testInfo) => {
  const me = ((await (await account.api.get("/api/auth/me")).json()) as { id: string }).id;
  const id = await makeProject(account.api, `Übersicht ${testInfo.project.name} ${Date.now()}`, me);
  await page.goto(`/projects/${id}`);
  const menu = await openProjectMenu(page);
  await menu.getByRole("menuitem", { name: "Übersicht" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
  await expect(page.getByRole("heading", { level: 1, name: "Übersicht" })).toBeVisible();

  const people = page.getByRole("region", { name: "Je Person" });
  const mine = people.getByRole("link", {
    name: `${account.name}: 2 offen, davon 1 überfällig, 0 erledigt`,
  });
  await expect(mine).toBeVisible();
  await expect(
    people.getByRole("link", { name: "Niemand: 1 offen, davon 0 überfällig, 1 erledigt" }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // The numbers as a table.
  await people.getByRole("button", { name: "Zahlen als Tabelle" }).click();
  await expect(people.getByRole("table", { name: "Je Person" })).toBeVisible();
  await expectNoAccessibilityViolations(page);

  // A bar leads to the board with that person as filter.
  await mine.click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}\\?person=${me}`));
  await expect(page.getByRole("group", { name: "Board" }).getByRole("article")).toHaveCount(2);
});

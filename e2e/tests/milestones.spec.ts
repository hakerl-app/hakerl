import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// C14 in the browser: a task becomes a milestone in its menu; the card shows the diamond and
// says the word.

test("a task is marked as milestone in its menu, and the card says so (C14)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Meilensteine ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${id}/tasks`, {
      data: { title: "Livegang", due: { date: "2030-01-20", time: null }, start: "2030-01-10" },
    })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("button", { name: "Menü der Aufgabe" }).click();
  await page.getByRole("menuitem", { name: "Als Meilenstein markieren" }).click();
  await expect(page.getByText("Ein wichtiger Termin, ohne Start")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Start", exact: true })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  const stored = (await (await account.api.get(`/api/tasks/${task.id}`)).json()) as {
    milestone: boolean;
    startDate: string | null;
  };
  expect(stored).toMatchObject({ milestone: true, startDate: null });

  await page.goto(`/projects/${id}`);
  await expect(
    page.getByRole("group", { name: "Board" }).getByRole("link", { name: "Meilenstein: Livegang" }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page);
});

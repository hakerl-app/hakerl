import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { closeDate, setDate } from "../support/date.js";
import { expect, test } from "../support/fixtures.js";
import { unfoldDetails } from "../support/task.js";

// A3 in the browser: the start of a task is set in the task view, before its due date, and
// stands in the table.

test("the start is set in the task, never after the due date, and stands in the table (A3)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Start ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${id}/tasks`, {
      data: { title: "Website texten", due: { date: "2030-01-20", time: null } },
    })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  const field = page.getByRole("combobox", { name: "Start", exact: true });
  await unfoldDetails(page);
  await expect(field).toHaveText(/Start hinzufügen/);
  await setDate(field, "2030-01-13");
  await expect(page.locator('[data-detail="start"]').getByText("Gespeichert")).toBeVisible();
  // Days after the due date cannot be chosen.
  await field.click();
  await expect(page.locator('[data-date="2030-01-20"]')).toBeEnabled();
  await expect(page.locator('[data-date="2030-01-21"]')).toBeDisabled();
  await closeDate(page);
  await expect(field).toHaveText(/So\., 13\. Jan\. 2030/);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  const stored = (await (await account.api.get(`/api/tasks/${task.id}`)).json()) as {
    startDate: string | null;
  };
  expect(stored.startDate).toBe("2030-01-13");

  // In the table "Start" is a column to switch on.
  await page.goto(`/projects/${id}?ansicht=tabelle`);
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader", { name: /^Start/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Spalten", exact: true }).click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: "Start" }).click();
  await page.keyboard.press("Escape");
  await expect(table.getByRole("columnheader", { name: /^Start/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Website texten/ })).toContainText(
    "So., 13. Jan. 2030",
  );
});

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { setDate } from "../support/date.js";
import { expect, test } from "../support/fixtures.js";
import { unfoldDetails } from "../support/task.js";

// A20 in the browser: the hard deadline is set beside the due date, may lie before it, and
// stands in words in the lists, on the board, in the calendar and in the time line.

test("the hard deadline is set in the task and stands in every view (A20)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Termin ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const create = async (data: object) =>
    (await (await account.api.post(`/api/projects/${id}/tasks`, { data })).json()) as {
      id: string;
    };
  const task = await create({
    title: "Angebot schicken",
    due: { date: "2030-01-20", time: null },
  });
  await create({ title: "Steuer abgeben", deadline: "2020-01-07" });

  await page.goto(`/tasks/${task.id}`);
  const field = page.getByRole("combobox", { name: "Harter Termin", exact: true });
  await unfoldDetails(page);
  await expect(field).toHaveText(/Harter Termin hinzufügen/);
  await setDate(field, "2030-01-18");
  await expect(field).toHaveText(/Fr\., 18\. Jan\. 2030/);
  await expect(page.getByText("Die Fälligkeit liegt nach dem harten Termin.")).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  const stored = (await (await account.api.get(`/api/tasks/${task.id}`)).json()) as {
    deadline: string | null;
    dueDate: string | null;
  };
  expect(stored).toMatchObject({ deadline: "2030-01-18", dueDate: "2030-01-20" });

  // The board, and the view of what is planned, where the missed deadline stands as overdue.
  await page.goto(`/projects/${id}`);
  await expect(page.getByText("Harter Termin verpasst")).toBeVisible();
  await expect(page.getByText(/^Muss bis Fr\., 18\. Jan\. 2030$/)).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.goto("/planned");
  const missed = page.getByRole("main").getByRole("listitem").filter({ hasText: "Steuer abgeben" });
  await expect(missed.first()).toContainText("Harter Termin verpasst");

  // In the table it is a column to switch on.
  await page.goto(`/projects/${id}?ansicht=tabelle`);
  const table = page.getByRole("table");
  await page.getByRole("button", { name: "Spalten", exact: true }).click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: "Harter Termin" }).click();
  await page.keyboard.press("Escape");
  await expect(table.getByRole("row", { name: /Angebot schicken/ })).toContainText(
    "Fr., 18. Jan. 2030",
  );
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

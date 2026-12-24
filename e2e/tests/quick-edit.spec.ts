import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { chooseView } from "../support/project-menu.js";
import { choose } from "../support/select.js";

// V68 of findings: what changes most often takes two clicks from the board or the
// list, without opening the task, and what is used all the time stands in sight.

test("due date, priority and column from the card, without opening the task (V68)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Schnell ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title: "Router tauschen" } })
  ).json()) as { id: string };
  const stored = async () =>
    (await (await account.api.get(`/api/tasks/${task.id}`)).json()) as {
      dueDate: string | null;
      priority: string;
      starred: boolean;
    };
  await page.goto(`/projects/${id}`);
  const name = "Schnell ändern: Router tauschen";
  await page.getByRole("button", { name }).click();
  const quick = page.getByRole("dialog", { name });
  await expect(quick).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  await quick.getByRole("button", { name: "Heute", exact: true }).click();
  await quick.getByRole("radio", { name: "Hoch" }).click();
  await quick.getByRole("button", { name: /^Als wichtig markieren/ }).click();
  await expect.poll(stored).toMatchObject({ priority: "HIGH", starred: true });
  expect((await stored()).dueDate).not.toBeNull();
  await expect(quick).toBeVisible();

  // Another column: the card moves, and the keyboard goes on at the card.
  await choose(quick.getByRole("combobox", { name: "Spalte" }), "In Arbeit");
  const column = page.getByRole("region", { name: "In Arbeit", exact: true });
  await expect(column.getByRole("article", { name: "Router tauschen" })).toBeAttached();
  await expect(column.getByRole("button", { name })).toBeFocused();

  // The row of a list has the same; on a phone its menu leads there.
  await page.keyboard.press("Escape");
  await chooseView(page, "Liste");
  if (phone) {
    // Read before the click: a fast server has stored the new day right after it.
    const before = (await stored()).dueDate;
    await page.getByRole("button", { name: "Menü der Aufgabe: Router tauschen" }).click();
    await page.getByRole("menuitem", { name: "Morgen fällig" }).click();
    await expect.poll(async () => (await stored()).dueDate).not.toBe(before);
  } else {
    await page.getByRole("button", { name }).click();
    await expect(quick).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name })).toBeFocused();
  }
});

test("a click on the name of a column renames it (V68)", async ({ page, account }, testInfo) => {
  test.skip(testInfo.project.name === "phone", "on a phone the columns are tabs");
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Spaltenname ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  await page.goto(`/projects/${id}`);
  await page.getByRole("button", { name: "In Arbeit", exact: true }).click();
  const column = page.getByRole("region", { name: "In Arbeit", exact: true });
  const field = column.getByRole("textbox");
  await field.fill("Läuft");
  await field.press("Enter");
  await expect(page.getByRole("region", { name: "Läuft", exact: true })).toBeVisible();
});

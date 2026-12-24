import type { APIRequestContext, Locator, Page } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { chooseView } from "../support/project-menu.js";

// C7 in the browser: the calendar of a project on the data of the board. The month shows a
// day as one control that opens its tasks; the week lists them; the period stays in the
// address; what has no due date stands below.

async function makeProject(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  for (const [title, due] of [
    ["Akkus bestellen", { date: "2030-01-15", time: "08:30" }],
    ["Firewall prüfen", { date: "2030-01-15", time: null }],
    ["Bericht schreiben", { date: "2030-01-31", time: null }],
    ["Irgendwann", null],
  ] as const) {
    const task = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title } })
    ).json()) as { id: string };
    if (due) {
      expect((await api.patch(`/api/tasks/${task.id}`, { data: { due } })).status()).toBe(200);
    }
  }
  return id;
}

test("the calendar shows the month and the week and opens a task (C7)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const id = await makeProject(account.api, `Kalender ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();
  await chooseView(page, "Kalender");
  await expect(page).toHaveURL(/[?&]ansicht=kalender/);
  await expect(page.getByRole("grid")).toBeVisible();

  // January 2030 through the address; it stays after a reload.
  await page.goto(`/projects/${id}?ansicht=kalender&monat=2030-01`);
  const month = page.getByRole("grid", { name: "Januar 2030" });
  await expect(month).toBeVisible();
  await page.reload();
  await expect(month).toBeVisible();
  const day = month.getByRole("button", { name: "Dienstag, 15. Januar 2030, 2 Aufgaben" });
  await expect(day).toBeVisible();
  if (!phone) await expect(day).toContainText("08:30Akkus bestellen");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBe(0);

  // The day opens its tasks; a task opens over the calendar.
  await day.click();
  const list = page.getByRole("dialog", { name: "Dienstag, 15. Januar 2030" });
  await expect(list.getByRole("link")).toHaveText(["08:30Akkus bestellen", "Firewall prüfen"]);
  await expectNoAccessibilityViolations(page);
  await list.getByRole("link", { name: "Firewall prüfen" }).click();
  const panel = page.getByRole("dialog", { name: "Firewall prüfen" });
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  // The keyboard: from the 15th two days on, then to the next month.
  await day.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(month.getByRole("button", { name: /^Donnerstag, 17\. Januar 2030/ })).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("grid", { name: "Februar 2030" })).toBeVisible();
  await expect(page).toHaveURL(/[?&]monat=2030-02/);

  // The week of the 31st lists its task as a link.
  await page.goto(`/projects/${id}?ansicht=kalender&woche=2030-01-28`);
  await expect(page.getByRole("link", { name: "Bericht schreiben" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBe(0);

  // Without a due date: below.
  await expect(
    page
      .getByRole("region", { name: /^Ohne Fälligkeit/ })
      .getByRole("link", { name: "Irgendwann" }),
  ).toBeVisible();
});

/** Drags with the mouse from the middle of one element to the middle of another. */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error("Not on the page");
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2 + 4, {
    steps: 4,
  });
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 15 });
  await page.mouse.up();
}

async function dueOf(api: APIRequestContext, projectId: string, title: string) {
  const board = (await (await api.get(`/api/projects/${projectId}/board`)).json()) as {
    tasks: { title: string; dueDate: string | null; dueAt: string | null }[];
  };
  const task = board.tasks.find((entry) => entry.title === title);
  return { date: task?.dueDate ?? null, at: task?.dueAt ?? null };
}

test("a task is dragged to another day, keeps its time, and goes back with „Rückgängig“ (C7)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "dragged with the mouse");
  // The month and the group below it fit on the screen: the mouse drags between them.
  await page.setViewportSize({ width: 1440, height: 1400 });
  const id = await makeProject(account.api, `Ziehen ${Date.now()}`);
  await page.goto(`/projects/${id}?ansicht=kalender&monat=2030-01`);
  const month = page.getByRole("grid", { name: "Januar 2030" });
  const cell = (day: number) =>
    month.getByRole("gridcell").filter({
      has: page.getByRole("button", { name: new RegExp(`^\\S+, ${String(day)}\\. Januar 2030`) }),
    });
  // The task with a time goes from the 15th to the 17th, at 08:30 still.
  await drag(page, cell(15).getByText("Akkus bestellen"), cell(17));
  await expect(
    month.getByRole("button", { name: "Donnerstag, 17. Januar 2030, 1 Aufgabe" }),
  ).toBeVisible();
  await expect
    .poll(() => dueOf(account.api, id, "Akkus bestellen"))
    .toEqual({ date: "2030-01-17", at: "2030-01-17T07:30:00.000Z" });
  // The notice offers the way back.
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect
    .poll(() => dueOf(account.api, id, "Akkus bestellen"))
    .toEqual({ date: "2030-01-15", at: "2030-01-15T07:30:00.000Z" });
  await expect(
    month.getByRole("button", { name: "Dienstag, 15. Januar 2030, 2 Aufgaben" }),
  ).toBeVisible();

  // A click on a day after a drop opens nothing by itself; a plain click opens the list.
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // From "Ohne Fälligkeit" onto a day: due that day, without a time. Back under "Ohne
  // Fälligkeit" in the week: no due date.
  const undated = page.getByRole("region", { name: /^Ohne Fälligkeit/ });
  await drag(page, undated.getByRole("link", { name: "Irgendwann" }), cell(22));
  await expect
    .poll(() => dueOf(account.api, id, "Irgendwann"))
    .toEqual({ date: "2030-01-22", at: null });
  // A repeating task keeps its due date: without one its repetition would end.
  const repeating = (await (
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title: "Wochenbericht" } })
  ).json()) as { id: string };
  expect(
    (
      await account.api.patch(`/api/tasks/${repeating.id}`, {
        data: {
          due: { date: "2030-01-21", time: null },
          recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] },
        },
      })
    ).status(),
  ).toBe(200);
  await page.goto(`/projects/${id}?ansicht=kalender&woche=2030-01-21`);
  const week = page.getByRole("grid");
  await drag(page, week.getByRole("link", { name: "Wochenbericht" }), undated);
  await expect(page.getByText(/„Wochenbericht“ wiederholt sich/)).toBeVisible();
  await expect(week.getByRole("link", { name: "Wochenbericht" })).toBeVisible();
  expect(await dueOf(account.api, id, "Wochenbericht")).toEqual({ date: "2030-01-21", at: null });
  await drag(page, week.getByRole("link", { name: "Irgendwann" }), undated);
  await expect(undated.getByRole("link", { name: "Irgendwann" })).toBeVisible();
  await expect.poll(() => dueOf(account.api, id, "Irgendwann")).toEqual({ date: null, at: null });
  // The drop opened no task.
  await expect(page.getByRole("dialog", { name: "Irgendwann" })).toHaveCount(0);
  await page.reload();
  await expect(undated.getByRole("link", { name: "Irgendwann" })).toBeVisible();
});

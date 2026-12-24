import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// C12 in the browser: the timeline of a project, the third kind of the calendar, with bars,
// a milestone and a line between a predecessor and its successor (A14, C14).

async function makeProject(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const make = async (data: object) =>
    ((await (await api.post(`/api/projects/${id}/tasks`, { data })).json()) as { id: string }).id;
  const konzept = await make({
    title: "Konzept",
    start: "2030-01-02",
    due: { date: "2030-01-08", time: null },
  });
  const umsetzung = await make({
    title: "Umsetzung",
    start: "2030-01-09",
    due: { date: "2030-01-20", time: null },
  });
  await make({ title: "Livegang", due: { date: "2030-01-24", time: null }, milestone: true });
  await make({ title: "Irgendwann" });
  expect(
    (
      await api.post(`/api/tasks/${umsetzung}/relations`, {
        data: { kind: "WAITS_FOR", taskId: konzept },
      })
    ).status(),
  ).toBe(201);
  return { id, konzept, umsetzung };
}

test("the timeline shows bars, a milestone and a dependency, and fits (C12)", async ({
  page,
  account,
}, testInfo) => {
  const { id, konzept, umsetzung } = await makeProject(
    account.api,
    `Zeitleiste ${testInfo.project.name} ${String(Date.now())}`,
  );
  await page.goto(`/projects/${id}?ansicht=kalender&monat=2030-01`);
  await page
    .getByRole("radiogroup", { name: "Zeitraum" })
    .getByRole("radio", { name: "Zeitleiste" })
    .click();
  await expect(page).toHaveURL(/[?&]zeitleiste=2030-01/);
  const timeline = page.getByRole("region", { name: "Januar 2030" });
  await expect(timeline.getByRole("link", { name: /^Konzept, 2\.–8\. Jan\./ })).toBeVisible();
  await expect(timeline.getByRole("link", { name: /^Meilenstein: Livegang/ })).toBeVisible();
  await expect(
    timeline.getByRole("link", { name: /^Umsetzung.*wartet auf Konzept/ }),
  ).toBeVisible();
  await expect(timeline.locator(`[data-line="${konzept} ${umsetzung}"]`)).toHaveCount(1);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath("timeline.png") });

  // A row opens its task.
  await timeline.getByRole("link", { name: /^Konzept/ }).click();
  await expect(page.getByRole("dialog", { name: "Konzept" })).toBeVisible();
});

async function dates(api: APIRequestContext, taskId: string) {
  const task = (await (await api.get(`/api/tasks/${taskId}`)).json()) as {
    startDate: string | null;
    dueDate: string | null;
  };
  return { start: task.startDate, due: task.dueDate };
}

test("a bar is dragged to other days, by its middle and by its end, with „Rückgängig“ (C12)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "dragged with the mouse");
  await page.setViewportSize({ width: 1440, height: 900 });
  const { id, konzept, umsetzung } = await makeProject(account.api, `Ziehen ${String(Date.now())}`);
  await page.goto(`/projects/${id}?ansicht=kalender&zeitleiste=2030-01`);
  const bar = (taskId: string) => page.locator(`[data-bar="${taskId}"]`).locator("..");
  await expect(bar(umsetzung)).toBeVisible();
  const day = 24;

  // The middle of "Umsetzung" two days later: start and due date move alike.
  const box = await bar(umsetzung).boundingBox();
  if (!box) throw new Error("No bar");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, { steps: 3 });
  await page.mouse.move(box.x + box.width / 2 + 2 * day, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => dates(account.api, umsetzung))
    .toEqual({ start: "2030-01-11", due: "2030-01-22" });
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect
    .poll(() => dates(account.api, umsetzung))
    .toEqual({ start: "2030-01-09", due: "2030-01-20" });

  // The right end of "Konzept" one day later: only the due date changes.
  const konzeptBox = await bar(konzept).boundingBox();
  if (!konzeptBox) throw new Error("No bar");
  const edge = { x: konzeptBox.x + konzeptBox.width - 1, y: konzeptBox.y + konzeptBox.height / 2 };
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x + 6, edge.y, { steps: 3 });
  await page.mouse.move(edge.x + day, edge.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => dates(account.api, konzept))
    .toEqual({ start: "2030-01-02", due: "2030-01-09" });
});

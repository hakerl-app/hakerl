import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { closeFilter, openFilter } from "../support/project-menu.js";

// C8 in the browser: "Gruppieren nach" on the board makes swimlanes. A card moves between the
// columns of its lane, and keeps its place among the cards of the other lanes.

interface Board {
  columns: { id: string; name: string }[];
  tasks: { title: string; columnId: string; position: number }[];
}

async function makeProject(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const { columns } = (await (await api.get(`/api/projects/${id}/board`)).json()) as Board;
  const column = (title: string) => columns.find((entry) => entry.name === title)?.id ?? "";
  for (const [title, priority] of [
    ["Alpha", "HIGH"],
    ["Beta", "LOW"],
    ["Gamma", "HIGH"],
  ] as const) {
    const task = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title, columnId: column("Offen") } })
    ).json()) as { id: string };
    expect((await api.patch(`/api/tasks/${task.id}`, { data: { priority } })).status()).toBe(200);
  }
  return { id, column };
}

async function stored(api: APIRequestContext, id: string, columnId: string) {
  const board = (await (await api.get(`/api/projects/${id}/board`)).json()) as Board;
  return board.tasks
    .filter((task) => task.columnId === columnId)
    .sort((a, b) => a.position - b.position)
    .map((task) => task.title);
}

test("the board in lanes by priority: a card moves within its lane (C8)", async ({
  page,
  account,
}, testInfo) => {
  const { id, column } = await makeProject(
    account.api,
    `Bahnen ${testInfo.project.name} ${Date.now()}`,
  );
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();

  // "Gruppieren nach" in the window of the filter: on the board it makes lanes.
  const filters = await openFilter(page);
  await choose(filters.getByLabel("Gruppieren nach"), "Priorität");
  await expect(page).toHaveURL(/[?&]gruppe=priority/);
  await closeFilter(page);
  const high = page.getByRole("group", { name: "Board der Bahn Hoch" });
  const low = page.getByRole("group", { name: "Board der Bahn Niedrig" });
  await expect(high).toBeVisible();
  await expect(low).toBeVisible();
  const cards = (lane: typeof high, name: string) =>
    lane.getByRole("region", { name: `${name}, Bahn ${lane === high ? "Hoch" : "Niedrig"}` });
  await expect(cards(high, "Offen").getByRole("article")).toHaveText([/Alpha/, /Gamma/]);
  await expect(cards(low, "Offen").getByRole("article")).toHaveText([/Beta/]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // Gamma one column to the right, by keyboard, in its lane.
  const spoken = page.getByRole("status").filter({ hasText: "Gamma" });
  await pickUp(page, high.getByRole("button", { name: "Karte verschieben: Gamma" }));
  // The place is told among the cards of the lane.
  await expect(spoken).toHaveText("Gamma: Spalte Offen, Stelle 2 von 2.");
  await page.keyboard.press("ArrowRight");
  await expect(spoken).toContainText("Spalte In Arbeit");
  await page.keyboard.press("Space");
  await expect(spoken).toContainText("Gamma abgelegt in Spalte In Arbeit");
  await expect.poll(() => stored(account.api, id, column("In Arbeit"))).toEqual(["Gamma"]);
  await expect(cards(high, "In Arbeit").getByRole("article")).toHaveText([/Gamma/]);
  // Gamma stays in its lane; Beta of the other lane did not move.
  await expect(cards(low, "Offen").getByRole("article")).toHaveText([/Beta/]);
  await expect.poll(() => stored(account.api, id, column("Offen"))).toEqual(["Alpha", "Beta"]);

  // Back to the board without lanes.
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();
});

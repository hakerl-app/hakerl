import type { APIRequestContext } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { openDetail, taskPanel, trashTask, undoNotice } from "../support/task.js";

// V52 (G5): what was just done is undone with "Rückgängig" in the notice at the bottom. The
// server holds the state from before again, the place of the card in its column too.

interface Board {
  columns: { id: string; name: string }[];
  tasks: { title: string; columnId: string; position: number }[];
}

/** A project with the cards Alpha, Beta and Gamma in "Offen", made through the API. */
async function makeBoard(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const { columns } = (await (await api.get(`/api/projects/${id}/board`)).json()) as Board;
  const column = (title: string) => columns.find((entry) => entry.name === title)?.id ?? "";
  for (const title of ["Alpha", "Beta", "Gamma"]) {
    await api.post(`/api/projects/${id}/tasks`, { data: { title, columnId: column("Offen") } });
  }
  return { id, column };
}

/** The titles of each column as the server stores them, top to bottom. */
async function stored(api: APIRequestContext, projectId: string) {
  const board = (await (await api.get(`/api/projects/${projectId}/board`)).json()) as Board;
  return Object.fromEntries(
    board.columns.map((column) => [
      column.name,
      board.tasks
        .filter((task) => task.columnId === column.id)
        .sort((a, b) => a.position - b.position)
        .map((task) => task.title),
    ]),
  );
}

test("a task in the trash comes back to its place with „Rückgängig“ (V52)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = await makeBoard(account.api, `Rückgängig ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  await page.getByRole("main").getByRole("link", { name: "Beta", exact: true }).click();
  await expect(taskPanel(page, "Beta")).toBeVisible();

  // Nothing asks; the card is gone, in the browser and on the server.
  await trashTask(page);
  await expect(page.getByRole("main").getByRole("link", { name: "Beta", exact: true })).toHaveCount(
    0,
  );
  expect((await stored(account.api, id))["Offen"]).toEqual(["Alpha", "Gamma"]);

  // The notice says what happened. While the pointer rests on it, it stays.
  const notice = undoNotice(page);
  await expect(notice).toHaveText(/„Beta“ liegt im Papierkorb\./);
  await notice.hover();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(notice).toHaveCount(0);
  await expect(
    page.getByRole("main").getByRole("link", { name: "Beta", exact: true }),
  ).toBeVisible();
  expect((await stored(account.api, id))["Offen"]).toEqual(["Alpha", "Beta", "Gamma"]);
});

test("a tick on the board is undone: open again, at its place (V52)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = await makeBoard(account.api, `Abgehakt ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  await page.getByRole("checkbox", { name: "Erledigt: Beta" }).click();
  // Checked off, the card went to the top of the done column (spec 4.4).
  await expect.poll(async () => (await stored(account.api, id))["Erledigt"]).toEqual(["Beta"]);
  const notice = undoNotice(page);
  await expect(notice).toHaveText(/„Beta“ erledigt\./);
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(notice).toHaveCount(0);
  expect(await stored(account.api, id)).toMatchObject({
    Offen: ["Alpha", "Beta", "Gamma"],
    Erledigt: [],
  });
  await expect(page.getByRole("checkbox", { name: "Erledigt: Beta" })).not.toBeChecked();
});

test("a tick of a repeating task in the panel is undone: the next one goes, the rule comes back (V52)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = await makeBoard(account.api, `Serie ${testInfo.project.name} ${Date.now()}`);
  const { id: taskId } = (await (
    await account.api.post(`/api/projects/${id}/tasks`, {
      data: { title: "Sicherung prüfen", due: { date: "2026-11-30", time: null } },
    })
  ).json()) as { id: string };
  const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };
  await account.api.patch(`/api/tasks/${taskId}`, { data: { recurrence: weekly } });

  await page.goto(`/projects/${id}`);
  await page.getByRole("main").getByRole("link", { name: "Sicherung prüfen", exact: true }).click();
  const panel = taskPanel(page, "Sicherung prüfen");
  await panel.getByRole("checkbox", { name: "Erledigt" }).click();
  await expect(panel.getByRole("checkbox", { name: "Erledigt" })).toBeChecked();
  const notice = undoNotice(page);
  await expect(notice).toHaveText(/„Sicherung prüfen“ erledigt\./);
  // The notice belongs to what happened in the panel: a click on it leaves the panel open.
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(notice).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: "Erledigt" })).not.toBeChecked();
  const task = (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
    done: boolean;
    recurrence: unknown;
    nextTask: unknown;
  };
  expect(task).toMatchObject({ done: false, recurrence: weekly, nextTask: null });
  expect((await stored(account.api, id))["Offen"]).toEqual([
    "Alpha",
    "Beta",
    "Gamma",
    "Sicherung prüfen",
  ]);
});

test("a card moved on the board goes back to its column and place (V52)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "On a phone the columns are tabs; moving there is tested in board.spec.ts",
  );
  const { id } = await makeBoard(account.api, `Verschoben ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  // By keyboard: Beta one column to the right.
  const spoken = page.getByRole("status").filter({ hasText: "Beta" });
  await pickUp(page, board.getByRole("button", { name: "Karte verschieben: Beta" }));
  // The place is spoken once the card is picked up and measured; then the arrows work.
  await expect(spoken).toHaveText("Beta: Spalte Offen, Stelle 2 von 3.");
  await page.keyboard.press("ArrowRight");
  await expect(spoken).toContainText("Spalte In Arbeit");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await stored(account.api, id))["In Arbeit"]).toEqual(["Beta"]);
  const notice = undoNotice(page);
  await expect(notice).toHaveText(/„Beta“ verschoben\./);
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(notice).toHaveCount(0);
  expect(await stored(account.api, id)).toMatchObject({
    Offen: ["Alpha", "Beta", "Gamma"],
    "In Arbeit": [],
  });
  await expect(
    board.getByRole("region", { name: "Offen", exact: true }).getByRole("article"),
  ).toHaveText([/Alpha/, /Beta/, /Gamma/]);
});

test("a task moved to another project comes back to its project and place (V52)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name} ${Date.now()}`;
  const { id } = await makeBoard(account.api, `Herkunft ${tag}`);
  const target = `Ziel ${tag}`;
  await account.api.post("/api/projects", { data: { name: target, visibility: "PRIVATE" } });
  await page.goto(`/projects/${id}`);
  await page.getByRole("main").getByRole("link", { name: "Beta", exact: true }).click();
  await expect(taskPanel(page, "Beta")).toBeVisible();
  const row = await openDetail(page, "Projekt");
  await choose(page.getByRole("combobox", { name: "Projekt der Aufgabe" }), target);
  await row.getByRole("button", { name: "Verschieben" }).click();
  await expect
    .poll(async () => (await stored(account.api, id))["Offen"])
    .toEqual(["Alpha", "Gamma"]);

  const notice = undoNotice(page);
  await expect(notice).toHaveText(/„Beta“ verschoben\./);
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(notice).toHaveCount(0);
  expect((await stored(account.api, id))["Offen"]).toEqual(["Alpha", "Beta", "Gamma"]);
});

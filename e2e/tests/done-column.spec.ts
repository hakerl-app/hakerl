import type { APIRequestContext } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { expect, test } from "../support/fixtures.js";
import { doneSign } from "../support/board.js";
import { chooseView, openColumnMenu } from "../support/project-menu.js";

// U2 of findings with C11: cards are checked off on the board, and the done column
// and "done" go together (spec 4.4).

interface Board {
  columns: { id: string; name: string; done: boolean }[];
  tasks: { title: string; columnId: string; position: number; done: boolean }[];
}

/**
 * A board with exactly the columns Offen, In Arbeit, Erledigt (none marked as done column)
 * and the cards Alpha, Beta, Gamma in "Offen".
 */
async function makeBoard(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const start = ((await (await api.get(`/api/projects/${id}/board`)).json()) as Board).columns;
  await api.patch(`/api/columns/${start[0]?.id ?? ""}`, { data: { name: "Offen", done: false } });
  for (const extra of start.slice(1)) await api.delete(`/api/columns/${extra.id}`);
  for (const column of ["In Arbeit", "Erledigt"]) {
    await api.post(`/api/projects/${id}/columns`, { data: { name: column } });
  }
  for (const title of ["Alpha", "Beta", "Gamma"]) {
    await api.post(`/api/projects/${id}/tasks`, {
      data: { title, columnId: start[0]?.id ?? "" },
    });
  }
  return id;
}

/** What the server stores: per column the titles from top to bottom, done ones with a mark. */
async function stored(api: APIRequestContext, projectId: string) {
  const board = (await (await api.get(`/api/projects/${projectId}/board`)).json()) as Board;
  return Object.fromEntries(
    board.columns.map((column) => [
      column.name,
      board.tasks
        .filter((task) => task.columnId === column.id)
        .sort((a, b) => a.position - b.position)
        .map((task) => (task.done ? `${task.title} ✓` : task.title)),
    ]),
  );
}

test("a card dragged into the done column is checked off, dragged out it is open again (U2, C11)", async ({
  page,
  account,
}, testInfo) => {
  const id = await makeBoard(account.api, `Erledigt ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const lane = (name: string) => board.getByRole("region", { name, exact: true });
  await expect(lane("Offen").getByRole("article")).toHaveText([/Alpha/, /Beta/, /Gamma/]);

  // The column "Erledigt" becomes the done column, with the switch in its menu (V30).
  const sign = doneSign(page, "Erledigt");
  await expect(sign).toHaveCount(0);
  const mark = (await openColumnMenu(page, "Erledigt")).getByRole("menuitemcheckbox", {
    name: "Als Erledigt-Spalte",
  });
  await expect(mark).not.toBeChecked();
  await mark.click();
  // Marked with a sign that has a name, for screen readers and as a hint for the mouse (V27).
  // (On a phone the sign stands in the tab of the column, with its name for screen readers.)
  await expect(sign).toBeAttached();
  if (testInfo.project.name !== "phone") {
    await expect(sign).toBeVisible();
    await expect(sign).toHaveAttribute("title", "Erledigt-Spalte");
  }
  // The menu shows the state.
  await expect(
    (await openColumnMenu(page, "Erledigt")).getByRole("menuitemcheckbox", {
      name: "Als Erledigt-Spalte",
    }),
  ).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // By keyboard: Beta two columns to the right, into the done column.
  const spoken = page.getByRole("status").filter({ hasText: "Beta" });
  await pickUp(page, board.getByRole("button", { name: "Karte verschieben: Beta" }));
  await page.keyboard.press("ArrowRight");
  await expect(spoken).toContainText("Spalte In Arbeit");
  await page.keyboard.press("ArrowRight");
  await expect(spoken).toContainText("Spalte Erledigt");
  await page.keyboard.press("Space");
  await expect(spoken).toContainText("Beta abgelegt in Spalte Erledigt");

  // Struck through, with the word "Erledigt", and its box is checked.
  const card = lane("Erledigt").getByRole("article", { name: "Beta" });
  await expect(card.getByRole("link", { name: "Beta" })).toHaveClass(/line-through/);
  await expect(card.getByText("Erledigt", { exact: true })).toBeVisible();
  await expect(card.getByRole("checkbox", { name: "Erledigt: Beta" })).toBeChecked();
  await expect
    .poll(() => stored(account.api, id))
    .toEqual({
      Offen: ["Alpha", "Gamma"],
      "In Arbeit": [],
      Erledigt: ["Beta ✓"],
    });

  // Dragged out again: open, not struck through.
  await pickUp(page, board.getByRole("button", { name: "Karte verschieben: Beta" }));
  await page.keyboard.press("ArrowLeft");
  await expect(spoken).toContainText("Spalte In Arbeit");
  await page.keyboard.press("Space");
  const back = lane("In Arbeit").getByRole("article", { name: "Beta" });
  await expect(back.getByRole("link", { name: "Beta" })).not.toHaveClass(/line-through/);
  await expect(back.getByRole("checkbox", { name: "Erledigt: Beta" })).not.toBeChecked();
  await expect
    .poll(() => stored(account.api, id))
    .toEqual({
      Offen: ["Alpha", "Gamma"],
      "In Arbeit": ["Beta"],
      Erledigt: [],
    });
});

test("a card checked off at its box lies in the done column afterwards (U2, C11)", async ({
  page,
  account,
}, testInfo) => {
  const id = await makeBoard(account.api, `Abhaken ${testInfo.project.name} ${Date.now()}`);
  const columns = ((await (await account.api.get(`/api/projects/${id}/board`)).json()) as Board)
    .columns;
  const doneColumn = columns.find((column) => column.name === "Erledigt")?.id ?? "";
  expect(
    (await account.api.patch(`/api/columns/${doneColumn}`, { data: { done: true } })).status(),
  ).toBe(200);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const lane = (name: string) => board.getByRole("region", { name, exact: true });

  // By keyboard: the box of Alpha, space.
  const box = board.getByRole("checkbox", { name: "Erledigt: Alpha" });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(lane("Erledigt").getByRole("article")).toHaveText([/Alpha/]);
  await expect(lane("Offen").getByRole("article")).toHaveText([/Beta/, /Gamma/]);
  // The card was built anew in the done column; its box is checked and has the focus.
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  await expect(lane("Erledigt").getByRole("link", { name: "Alpha" })).toHaveClass(/line-through/);

  // A second one comes on top of it.
  await board.getByRole("checkbox", { name: "Erledigt: Gamma" }).click();
  await expect(lane("Erledigt").getByRole("article")).toHaveText([/Gamma/, /Alpha/]);
  await expect
    .poll(() => stored(account.api, id))
    .toEqual({
      Offen: ["Beta"],
      "In Arbeit": [],
      Erledigt: ["Gamma ✓", "Alpha ✓"],
    });

  // Unchecked in the done column: back at the end of the first other column, open.
  await board.getByRole("checkbox", { name: "Erledigt: Alpha" }).click();
  await expect(lane("Offen").getByRole("article")).toHaveText([/Beta/, /Alpha/]);
  await expect(board.getByRole("checkbox", { name: "Erledigt: Alpha" })).not.toBeChecked();

  // The list shows the same, with the done column marked in words.
  await chooseView(page, "Liste");
  const section = page.getByRole("region", { name: /^Erledigt 1 Aufgabe/ });
  await expect(section.getByText("Erledigt-Spalte")).toBeVisible();
  await expect(section.getByRole("link")).toHaveText([/Gamma/]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
});

test("without a done column checking off changes no column (U2)", async ({
  page,
  account,
}, testInfo) => {
  const id = await makeBoard(account.api, `Ohne ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const lane = (name: string) => board.getByRole("region", { name, exact: true });
  await expect(board.getByRole("img", { name: "Erledigt-Spalte" })).toHaveCount(0);

  const box = board.getByRole("checkbox", { name: "Erledigt: Beta" });
  await box.click();
  await expect(box).toBeChecked();
  // Still in "Offen", struck through, and below the open cards (V66).
  await expect(lane("Offen").getByRole("article")).toHaveText([/Alpha/, /Gamma/, /Beta/]);
  await expect(lane("Offen").getByRole("link", { name: "Beta" })).toHaveClass(/line-through/);
  await expect(lane("Erledigt").getByRole("article")).toHaveCount(0);
  await expect
    .poll(() => stored(account.api, id))
    .toEqual({
      Offen: ["Alpha", "Gamma", "Beta ✓"],
      "In Arbeit": [],
      Erledigt: [],
    });
});

test("in the list a checked task goes below the open ones by itself (V66)", async ({
  page,
  account,
}, testInfo) => {
  const id = await makeBoard(account.api, `Unten ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  await chooseView(page, "Liste");
  const rows = page.locator("[data-task-row]");
  await expect(rows).toHaveText([/Alpha/, /Beta/, /Gamma/]);
  // The one in the middle: it stands at the bottom, on the page and on the server.
  await page.getByRole("checkbox", { name: "Erledigt: Beta" }).click();
  await expect(rows).toHaveText([/Alpha/, /Gamma/, /Beta/]);
  await expect
    .poll(() => stored(account.api, id))
    .toMatchObject({
      Offen: ["Alpha", "Gamma", "Beta ✓"],
    });
  // Opened again, it is among the open ones.
  await page.getByRole("checkbox", { name: "Erledigt: Alpha" }).click();
  await expect(rows.first()).toHaveText(/Gamma/);
});

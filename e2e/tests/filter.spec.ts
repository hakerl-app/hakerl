import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { chooseView, closeFilter, expectFilterCount, openFilter } from "../support/project-menu.js";

// C3 in the interface: the tasks of a project filtered and grouped, on the board and in the
// list. The choice stands in the address.

interface Board {
  columns: { id: string; name: string }[];
}

/** A board with two columns and four tasks that differ in priority and due date. */
async function makeProject(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const first = ((await (await api.get(`/api/projects/${id}/board`)).json()) as Board).columns[0];
  await api.patch(`/api/columns/${first?.id ?? ""}`, { data: { name: "Offen" } });
  const columns = (await (
    await api.post(`/api/projects/${id}/columns`, { data: { name: "In Arbeit" } })
  ).json()) as { id: string; name: string }[];
  const column = (title: string) => columns.find((entry) => entry.name === title)?.id ?? "";
  for (const [title, where, extra] of [
    ["Dringend Alpha", "Offen", { priority: "HIGH", due: { date: "2020-03-01", time: null } }],
    ["Dringend Beta", "In Arbeit", { priority: "HIGH" }],
    ["Ruhig Gamma", "Offen", {}],
    ["Ruhig Delta", "In Arbeit", { priority: "LOW" }],
  ] as const) {
    const task = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title, columnId: column(where) } })
    ).json()) as { id: string };
    if (Object.keys(extra).length > 0) {
      expect((await api.patch(`/api/tasks/${task.id}`, { data: extra })).status()).toBe(200);
    }
  }
  return id;
}

test("the board is filtered; the filter stays in the address and survives a reload (C3)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const id = await makeProject(account.api, `Filter ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const cards = (name: string) =>
    board.getByRole("region", { name, exact: true }).getByRole("article");
  await expect(cards("Offen")).toHaveText([/Dringend Alpha/, /Ruhig Gamma/]);

  // Closed at first; the button in the header (on a phone the entry of the menu) opens one
  // window with the five features (V31).
  await expect(page.getByRole("dialog", { name: "Aufgaben filtern" })).toHaveCount(0);
  let filters = await openFilter(page);
  for (const name of ["Person", "Label", "Priorität", "Fälligkeit", "Kunde"]) {
    await expect(filters.getByRole("combobox", { name, exact: true })).toBeVisible();
  }
  // On the board the grouping makes swimlanes (C8, tests/swimlanes.spec.ts).
  await expect(filters.getByRole("combobox", { name: "Gruppieren nach" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await choose(filters.getByLabel("Priorität"), "Hoch");
  // A choice counts at once; the window stays for the next one.
  await expect(page).toHaveURL(/[?&]prio=HIGH/);
  await expect(filters.getByLabel("Priorität")).toHaveAttribute("data-value", "HIGH");
  await closeFilter(page);

  await expect(cards("Offen")).toHaveText([/Dringend Alpha/]);
  await expect(cards("In Arbeit")).toHaveText([/Dringend Beta/]);
  await expect(page.getByText("2 von 4 Aufgaben")).toBeVisible();
  // Said in words and with a number: one filter is on. It stands as a chip below the title.
  await expectFilterCount(page, 1);
  const chip = (text: string) =>
    page.getByRole("main").getByRole("button", { name: `${text} entfernen`, exact: true });
  await expect(chip("Priorität: Hoch")).toBeVisible();
  // Nothing is ordered by hand or added meanwhile.
  await expect(board.getByRole("button", { name: /^Karte verschieben/ })).toHaveCount(0);
  await expect(board.getByRole("button", { name: /^Aufgabe in .* anlegen$/ })).toHaveCount(0);
  await expect(board.getByRole("textbox", { name: /^Neue Aufgabe in/ })).toHaveCount(0);
  await expect(page.getByText(/Solange ein Filter aktiv ist/)).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  const overflow = () => pageOverflow(page);
  expect(await overflow()).toBeLessThanOrEqual(0);

  // A second filter narrows further.
  filters = await openFilter(page);
  await choose(filters.getByLabel("Fälligkeit"), "Überfällig");
  await closeFilter(page);
  await expect(cards("Offen")).toHaveText([/Dringend Alpha/]);
  await expect(cards("In Arbeit")).toHaveCount(0);
  await expect(page.getByText("1 von 4 Aufgaben")).toBeVisible();
  await expectFilterCount(page, 2);

  // The address holds the filter: after a reload it is still on. The window is closed; the
  // chips say what is on, and the fields of the window show it.
  await page.reload();
  await expect(cards("Offen")).toHaveText([/Dringend Alpha/]);
  await expect(cards("In Arbeit")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Aufgaben filtern" })).toHaveCount(0);
  await expect(chip("Priorität: Hoch")).toBeVisible();
  await expect(chip("Fälligkeit: Überfällig")).toBeVisible();
  filters = await openFilter(page);
  await expect(filters.getByLabel("Priorität")).toHaveAttribute("data-value", "HIGH");
  await expect(filters.getByLabel("Fälligkeit")).toHaveAttribute("data-value", "overdue");
  await closeFilter(page);

  // The same filter in the list.
  await chooseView(page, "Liste");
  await expect(page.getByRole("link", { name: /Dringend Alpha/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Dringend Beta/ })).toHaveCount(0);

  // One filter goes with its chip, by keyboard: the chip that is left takes the focus.
  await chip("Priorität: Hoch").focus();
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/prio=/);
  await expect(page).toHaveURL(/faellig=overdue/);
  await expect(chip("Priorität: Hoch")).toHaveCount(0);
  await expect(chip("Fälligkeit: Überfällig")).toBeFocused();

  // "Alle entfernen" by keyboard: everything is back, the focus on the filter button.
  const reset = page.getByRole("main").getByRole("button", { name: "Alle entfernen" });
  await reset.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: /Ruhig Delta/ })).toBeVisible();
  await expect(page).not.toHaveURL(/prio=|faellig=/);
  await expect(reset).toHaveCount(0);
  // On a phone the filter is an entry of the menu: its button takes the focus there.
  await expect(
    phone
      ? page.getByRole("button", { name: "Menü des Projekts", exact: true })
      : page.getByRole("button", { name: "Filter", exact: true }),
  ).toBeFocused();
});

test("the list is grouped by priority and by due date (C3)", async ({
  page,
  account,
}, testInfo) => {
  const id = await makeProject(account.api, `Gruppen ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}?ansicht=liste`);
  await expect(page.getByRole("heading", { level: 3, name: /^Offen/ })).toBeVisible();
  // The grouping of the list stands in the window of the filter, below the five features.
  const group = async (by: string) => {
    const filters = await openFilter(page);
    await choose(filters.getByLabel("Gruppieren nach"), by);
    await closeFilter(page);
  };
  await group("Priorität");
  await expect(page).toHaveURL(/gruppe=priority/);

  // The highest priority first; the names are words.
  const sections = page.getByRole("region", { name: /\d Aufgaben?$/ });
  await expect(sections).toHaveCount(3);
  await expect(sections.nth(0).getByRole("heading", { level: 3 })).toContainText("Hoch");
  await expect(sections.nth(0).getByRole("link")).toHaveText([/Dringend Alpha/, /Dringend Beta/]);
  await expect(sections.nth(1).getByRole("heading", { level: 3 })).toContainText("Niedrig");
  await expect(sections.nth(2).getByRole("heading", { level: 3 })).toContainText("Keine");
  await expect(page.getByText(/In dieser Gruppierung/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Verschieben: / })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  await group("Fälligkeit");
  await expect(sections).toHaveCount(2);
  await expect(sections.nth(0).getByRole("heading", { level: 3 })).toContainText("Überfällig");
  await expect(sections.nth(1).getByRole("heading", { level: 3 })).toContainText("Ohne Fälligkeit");
  // Checking a task off in a group moves it to "Erledigt".
  await sections.nth(1).getByRole("checkbox", { name: "Erledigt: Ruhig Gamma" }).click();
  await expect(sections).toHaveCount(3);
  await expect(sections.nth(2).getByRole("heading", { level: 3 })).toContainText("Erledigt");
  await expect(sections.nth(2).getByRole("link")).toHaveText([/Ruhig Gamma/]);

  // Back to the columns: the handles for ordering are back; on a phone (V54) the rows are
  // ordered from their menu ("Nach oben", "Nach unten") or with a long press.
  await group("Spalte");
  await expect(page.getByRole("heading", { level: 3, name: /^Offen/ })).toBeVisible();
  if (testInfo.project.name === "phone") {
    await page.getByRole("button", { name: "Menü der Aufgabe: Dringend Beta" }).click();
    await expect(
      page.getByRole("menu").getByRole("menuitem", { name: "Nach unten" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await expect(page.getByRole("button", { name: /^Verschieben: / })).toHaveCount(4);
  }
});

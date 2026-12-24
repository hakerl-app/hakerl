import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { expectColumns } from "../support/board.js";
import { chooseView, openColumnMenu, showColumn, walkTo } from "../support/project-menu.js";

// C1, C2, C4 and G2 in the interface: the board of a project, cards dragged between columns,
// and the same order for everybody (spec 4.4).

interface Board {
  columns: { id: string; name: string }[];
  tasks: { title: string; columnId: string; position: number }[];
}

/**
 * A project with four cards, made through the API. A new project starts with the columns
 * Offen, In Arbeit and Erledigt (U6). These tests are about the order of cards and columns:
 * "Erledigt" is no done column here; what that does is tested in done-column.spec.ts.
 */
async function makeBoard(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const { columns } = (await (await api.get(`/api/projects/${id}/board`)).json()) as Board;
  const column = (title: string) => columns.find((entry) => entry.name === title)?.id ?? "";
  await api.patch(`/api/columns/${column("Erledigt")}`, { data: { done: false } });
  for (const [title, where] of [
    ["Alpha", "Offen"],
    ["Beta", "Offen"],
    ["Gamma", "Offen"],
    ["Xenon", "In Arbeit"],
  ] as const) {
    await api.post(`/api/projects/${id}/tasks`, { data: { title, columnId: column(where) } });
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

test("a card is dragged into another column and the order stays for everybody (C1, G2)", async ({
  page,
  account,
  playwright,
  baseURL,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { id } = await makeBoard(account.api, `Board ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);

  // A project with several columns opens as a board.
  const board = page.getByRole("group", { name: "Board" });
  const lane = (name: string) => board.getByRole("region", { name, exact: true });
  const cards = (name: string) => lane(name).getByRole("article");
  await expect(board.getByRole("region")).toHaveCount(3);
  await expect(cards("Offen")).toHaveText([/Alpha/, /Beta/, /Gamma/]);
  await expect(cards("In Arbeit")).toHaveText([/Xenon/]);
  await expect(cards("Erledigt")).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  // The board scrolls sideways by itself; the page never does.
  const overflow = () => pageOverflow(page);
  expect(await overflow()).toBeLessThanOrEqual(0);

  // By keyboard: pick Beta up, one column to the right, drop. Each step is spoken.
  const spoken = page.getByRole("status").filter({ hasText: "Beta" });
  const handle = board.getByRole("button", { name: "Karte verschieben: Beta" });
  await pickUp(page, handle);
  // The place is spoken once the card is picked up and measured; then the arrows work.
  await expect(spoken).toHaveText("Beta: Spalte Offen, Stelle 2 von 3.");
  await page.keyboard.press("ArrowRight");
  await expect(spoken).toContainText("Spalte In Arbeit");
  await page.keyboard.press("Space");
  await expect(spoken).toContainText("Beta abgelegt in Spalte In Arbeit");
  await expect(cards("Offen")).toHaveText([/Alpha/, /Gamma/]);
  await expect(lane("In Arbeit").getByRole("article", { name: "Beta" })).toBeVisible();
  await expect
    .poll(async () => (await stored(account.api, id))["In Arbeit"]?.sort())
    .toEqual(["Beta", "Xenon"]);

  // Within the column: Gamma above Alpha.
  const gamma = board.getByRole("button", { name: "Karte verschieben: Gamma" });
  await pickUp(page, gamma);
  await expect(page.getByRole("status").filter({ hasText: "Gamma" })).toHaveText(
    "Gamma: Spalte Offen, Stelle 2 von 2.",
  );
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("status").filter({ hasText: "Gamma" })).toContainText(
    "Stelle 1 von 2",
  );
  await page.keyboard.press("Space");
  await expect(cards("Offen")).toHaveText([/Gamma/, /Alpha/]);
  await expect
    .poll(async () => (await stored(account.api, id))["Offen"])
    .toEqual(["Gamma", "Alpha"]);

  if (!phone) {
    // By mouse: drag Alpha into the empty column Erledigt. It has no box of its own (V27):
    // the card is dropped where its button "Aufgabe" stands.
    const from = await lane("Offen").getByRole("article", { name: "Alpha" }).boundingBox();
    const to = await lane("Erledigt")
      .getByRole("button", { name: "Aufgabe in Erledigt anlegen" })
      .boundingBox();
    if (!from || !to) throw new Error("Card or column is not on the page");
    await page.mouse.move(from.x + 40, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.up();
    await expect(lane("Erledigt").getByRole("article", { name: "Alpha" })).toBeVisible();
    await expect.poll(async () => (await stored(account.api, id))["Erledigt"]).toEqual(["Alpha"]);
    // "Erledigt" is a field of the task, not the column: the card is not checked off.
    await expect(lane("Erledigt").getByRole("link", { name: "Alpha" })).not.toHaveClass(
      /line-through/,
    );
  }

  // The order stays after loading again, and it is the same for somebody else.
  const expected = await stored(account.api, id);
  await page.reload();
  await expect(cards("Offen")).toHaveText((expected["Offen"] ?? []).map((t) => new RegExp(t)));
  await expect(cards("In Arbeit")).toHaveCount(2);
  // Sharing is in the settings of the project (U4).
  await page.goto(`/projects/${id}/settings`);
  await choose(
    page.getByRole("group", { name: "Person hinzufügen" }).getByLabel("Person", { exact: true }),
    "Max Steiner",
  );
  await page
    .getByRole("group", { name: "Person hinzufügen" })
    .getByRole("button", { name: "Hinzufügen" })
    .click();
  await expect(page.getByRole("combobox", { name: "Rolle von Max Steiner" })).toBeVisible();
  const max = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  expect(await stored(max, id)).toEqual(expected);
  await max.dispose();

  // The list is the other look at the same tasks: one section per column, in the same order.
  await page.getByRole("link", { name: /^Zurück zu/ }).click();
  await expect(cards("Offen").first()).toBeVisible();
  await chooseView(page, "Liste");
  await expect(page).toHaveURL(/ansicht=liste/);
  const section = page.getByRole("region", { name: /^Offen/ });
  await expect(section.getByRole("link")).toHaveText(
    (expected["Offen"] ?? []).map((t) => new RegExp(t)),
  );
  await expectNoAccessibilityViolations(page);
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test("the list is ordered by hand, within and between its sections (G2)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = await makeBoard(account.api, `Liste ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}?ansicht=liste`);
  const section = (name: string) => page.getByRole("region", { name: new RegExp(`^${name}`) });
  await expect(section("Offen").getByRole("link")).toHaveText([/Alpha/, /Beta/, /Gamma/]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  if (testInfo.project.name === "phone") {
    // On a phone (V54): Gamma to the top from the menu of its row, without dragging.
    for (let step = 0; step < 2; step += 1) {
      await page.getByRole("button", { name: "Menü der Aufgabe: Gamma" }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Nach oben" }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
    await expect(section("Offen").getByRole("link")).toHaveText([/Gamma/, /Alpha/, /Beta/]);
    await expect
      .poll(async () => (await stored(account.api, id))["Offen"])
      .toEqual(["Gamma", "Alpha", "Beta"]);
    // Into the next section: Beta, dragged by the row itself, onto Xenon.
    const from = await section("Offen").getByText("Beta", { exact: true }).boundingBox();
    const to = await section("In Arbeit").getByText("Xenon", { exact: true }).boundingBox();
    if (!from || !to) throw new Error("Rows are not on the page");
    await page.mouse.move(from.x + 8, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, from.y + from.height / 2 + 12, { steps: 3 });
    await page.mouse.move(to.x + 8, to.y + to.height / 2, { steps: 15 });
    await page.mouse.up();
    await expect(section("In Arbeit").getByRole("link", { name: /Beta/ })).toBeVisible();
    await expect(section("Offen").getByRole("link")).toHaveText([/Gamma/, /Alpha/]);
    // The board below reads the order from the server: wait until the move is stored.
    await expect
      .poll(async () => [...((await stored(account.api, id))["In Arbeit"] ?? [])].sort())
      .toEqual(["Beta", "Xenon"]);
  } else {
    // Within a section: Gamma to the top, by keyboard.
    const spoken = (title: string) => page.getByRole("status").filter({ hasText: title });
    const gamma = page.getByRole("button", { name: "Verschieben: Gamma" });
    await pickUp(page, gamma);
    await expect(spoken("Gamma")).toHaveText("Gamma: Spalte Offen, Stelle 3 von 3.");
    await page.keyboard.press("ArrowUp");
    await expect(spoken("Gamma")).toHaveText("Gamma: Spalte Offen, Stelle 2 von 3.");
    await page.keyboard.press("ArrowUp");
    await expect(spoken("Gamma")).toHaveText("Gamma: Spalte Offen, Stelle 1 von 3.");
    await page.keyboard.press("Space");
    await expect(section("Offen").getByRole("link")).toHaveText([/Gamma/, /Alpha/, /Beta/]);
    await expect
      .poll(async () => (await stored(account.api, id))["Offen"])
      .toEqual(["Gamma", "Alpha", "Beta"]);

    // Into the next section: Beta, the last row of Offen, goes down to In Arbeit.
    const beta = page.getByRole("button", { name: "Verschieben: Beta" });
    await pickUp(page, beta);
    await expect(spoken("Beta")).toHaveText("Beta: Spalte Offen, Stelle 3 von 3.");
    await page.keyboard.press("ArrowDown");
    await expect(spoken("Beta")).toContainText("Spalte In Arbeit");
    await page.keyboard.press("Space");
    await expect(section("In Arbeit").getByRole("link", { name: /Beta/ })).toBeVisible();
    await expect(section("Offen").getByRole("link")).toHaveText([/Gamma/, /Alpha/]);
    await expect
      .poll(async () => [...((await stored(account.api, id))["In Arbeit"] ?? [])].sort())
      .toEqual(["Beta", "Xenon"]);
  }

  // The board shows the same order.
  const expected = await stored(account.api, id);
  await chooseView(page, "Board");
  const board = page.getByRole("group", { name: "Board" });
  await expect(
    board.getByRole("region", { name: "Offen", exact: true }).getByRole("article"),
  ).toHaveText((expected["Offen"] ?? []).map((title) => new RegExp(title)));
  await expect(
    board.getByRole("region", { name: "In Arbeit", exact: true }).getByRole("article"),
  ).toHaveText((expected["In Arbeit"] ?? []).map((title) => new RegExp(title)));
});

test("a plain list is ordered by hand too (G2, B5)", async ({ page, account }, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: {
      name: `Einkauf ${testInfo.project.name} ${Date.now()}`,
      visibility: "PRIVATE",
      kind: "LIST",
    },
  });
  const { id } = (await created.json()) as { id: string };
  for (const title of ["Milch", "Brot", "Butter"]) {
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title } });
  }
  await page.goto(`/projects/${id}`);
  const rows = page.getByRole("main").getByRole("link", { name: /^(Milch|Brot|Butter)$/ });
  await expect(rows).toHaveText(["Milch", "Brot", "Butter"]);

  if (testInfo.project.name === "phone") {
    // On a phone (V54) the menu of the row moves it, one place at a time.
    for (let step = 0; step < 2; step += 1) {
      await page.getByRole("button", { name: "Menü der Aufgabe: Butter" }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Nach oben" }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
    await expect(rows).toHaveText(["Butter", "Milch", "Brot"]);
    await page.reload();
    await expect(rows).toHaveText(["Butter", "Milch", "Brot"]);
    return;
  }
  const butter = page.getByRole("button", { name: "Verschieben: Butter" });
  await pickUp(page, butter);
  // One list, no columns to name.
  await expect(page.getByRole("status").filter({ hasText: "Butter" })).toHaveText(
    "Butter steht an Stelle 3 von 3.",
  );
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("status").filter({ hasText: "Butter" })).toHaveText(
    "Butter steht an Stelle 1 von 3.",
  );
  await page.keyboard.press("Space");
  await expect(rows).toHaveText(["Butter", "Milch", "Brot"]);
  await page.reload();
  await expect(rows).toHaveText(["Butter", "Milch", "Brot"]);
});

test("columns are added, renamed and deleted on the board (C1)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = await makeBoard(account.api, `Spalten ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const phone = testInfo.project.name === "phone";

  // "Neue Spalte" is in sight: in the header next to the filter, on a phone as "+" at the
  // tabs of the columns. The form opens above the board and takes the focus; Escape gives the
  // focus back to the button.
  const add = page.getByRole("button", { name: "Neue Spalte", exact: true });
  await expect(add).toBeInViewport();
  await add.focus();
  await page.keyboard.press("Enter");
  const newName = page.getByRole("textbox", { name: "Name der neuen Spalte" });
  await expect(newName).toBeFocused();
  await page.keyboard.type("Wartet");
  await page.keyboard.press("Enter");
  await expectColumns(page, ["Offen", "In Arbeit", "Erledigt", "Wartet"]);
  await expect(newName).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(newName).toHaveCount(0);
  await expect(add).toBeFocused();

  // Rename right in the title and move one place to the left (V30), all by keyboard: the
  // menu of the column keeps the focus.
  // (On a phone the one menu stands at the tabs, for the column of the chosen tab.)
  const columnMenu = (name: string) =>
    page.getByRole("button", { name: `Menü der Spalte ${name}`, exact: true });
  if (phone) await showColumn(page, "Wartet");
  await columnMenu("Wartet").focus();
  await page.keyboard.press("Enter");
  await walkTo(page, page.getByRole("menu"), "Umbenennen");
  const title = board.getByRole("textbox", { name: "Name der Spalte Wartet" });
  await expect(title).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  // The name is marked: typing replaces it.
  await page.keyboard.type("Wartet auf Kunde");
  await page.keyboard.press("Enter");
  await expectColumns(page, ["Offen", "In Arbeit", "Erledigt", "Wartet auf Kunde"]);
  await expect(title).toHaveCount(0);
  await expect(columnMenu("Wartet auf Kunde")).toBeFocused();
  await page.keyboard.press("Enter");
  await walkTo(page, page.getByRole("menu"), "Nach links");
  await expectColumns(page, ["Offen", "In Arbeit", "Wartet auf Kunde", "Erledigt"]);
  await expect(columnMenu("Wartet auf Kunde")).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Escape while renaming gives the new name up.
  await page.keyboard.press("Enter");
  await walkTo(page, page.getByRole("menu"), "Umbenennen");
  await page.keyboard.type("Verworfen");
  await page.keyboard.press("Escape");
  await expectColumns(page, ["Offen", "In Arbeit", "Wartet auf Kunde", "Erledigt"]);
  await expect(columnMenu("Wartet auf Kunde")).toBeFocused();

  // Delete "Offen": the question names where its three cards go. They come to "In Arbeit",
  // behind the card that is there.
  const menu = await openColumnMenu(page, "Offen");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await menu.getByRole("menuitem", { name: "Löschen" }).click();
  const question = page.getByRole("alertdialog", { name: "Spalte „Offen“ löschen?" });
  const target = question.getByRole("combobox", { name: "Die Aufgaben kommen in die Spalte" });
  await choose(target, "Erledigt");
  await choose(target, "In Arbeit");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await question.getByRole("button", { name: "Löschen", exact: true }).click();
  await expectColumns(page, ["In Arbeit", "Wartet auf Kunde", "Erledigt"]);
  await expect(
    board.getByRole("region", { name: "In Arbeit", exact: true }).getByRole("article"),
  ).toHaveText([/Xenon/, /Alpha/, /Beta/, /Gamma/]);
  expect(await stored(account.api, id)).toEqual({
    "In Arbeit": ["Xenon", "Alpha", "Beta", "Gamma"],
    "Wartet auf Kunde": [],
    Erledigt: [],
  });
});

test("the example project looks like the board of the design (C1, C4)", async ({
  browser,
  baseURL,
}, testInfo) => {
  // Max edits in the example project; the test only looks.
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(MEMBER.email);
  await page.getByLabel("Passwort").fill(MEMBER.password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  if (testInfo.project.name === "phone") {
    await page.getByRole("button", { name: "Menü öffnen" }).click();
  }
  await page
    .getByRole("navigation", { name: "Hauptmenü" })
    .getByRole("link", { name: "Kunden-Onboarding" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Kunden-Onboarding" })).toBeVisible();

  const board = page.getByRole("group", { name: "Board" });
  await expectColumns(page, ["Offen", "In Arbeit", "Wartet", "Erledigt"]);
  await expect(board.getByRole("article")).toHaveCount(8);
  const firewall = board.getByRole("article", { name: "Firewall-Regelwerk prüfen" });
  await expect(firewall).toContainText("Netzwerk");
  await expect(firewall).toContainText("2/5");
  await expect(firewall.getByText("Anna Kern")).toBeAttached();
  await expect(board.getByRole("article", { name: "Neuen Mitarbeiter anlegen" })).toContainText(
    "Heute",
  );
  await expect(board.getByRole("article", { name: "USV-Akkus nachbestellen" })).toContainText(
    /Überfällig/,
  );
  await expectNoAccessibilityViolations(page);
  await context.close();
});

test("keyboard dragging goes column by column and stays in its column at the end (review of phase 5)", async ({
  page,
  account,
}, testInfo) => {
  const name = `Tasten ${testInfo.project.name} ${Date.now()}`;
  const { id, column } = await makeBoard(account.api, name);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  await expect(board.getByRole("region")).toHaveCount(3);

  // Xenon is the only card of "In Arbeit"; "Offen" next to it is longer. Arrow down must not
  // leave the column: the next arrow right then leads into the empty column "Erledigt".
  const spoken = page.getByRole("status").filter({ hasText: "Xenon" });
  await pickUp(page, board.getByRole("button", { name: "Karte verschieben: Xenon" }));
  await expect(spoken).toHaveText("Xenon: Spalte In Arbeit, Stelle 1 von 1.");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(spoken).toHaveText("Xenon: Spalte Erledigt, Stelle 1 von 1.");
  await page.keyboard.press("Escape");
  await expect(spoken).toContainText("Verschieben abgebrochen");

  // An empty column between two long ones is not skipped: fill "Offen" and "Erledigt", empty
  // "In Arbeit", then go left from the bottom of "Erledigt".
  const xenon = (
    (await (await account.api.get(`/api/projects/${id}/board`)).json()) as {
      tasks: { id: string; title: string }[];
    }
  ).tasks.find((task) => task.title === "Xenon");
  await account.api.patch(`/api/tasks/${xenon?.id ?? ""}`, { data: { columnId: column("Offen") } });
  for (const title of ["R1", "R2", "R3", "R4", "R5", "R6"]) {
    await account.api.post(`/api/projects/${id}/tasks`, {
      data: { title, columnId: column("Erledigt") },
    });
  }
  await page.reload();
  await expect(board.getByRole("article")).toHaveCount(10);
  const last = page.getByRole("status").filter({ hasText: "R6" });
  await pickUp(page, board.getByRole("button", { name: "Karte verschieben: R6" }));
  await expect(last).toHaveText("R6: Spalte Erledigt, Stelle 6 von 6.");
  await page.keyboard.press("ArrowLeft");
  await expect(last).toHaveText("R6: Spalte In Arbeit, Stelle 1 von 1.");
  await page.keyboard.press("ArrowLeft");
  await expect(last).toContainText("R6: Spalte Offen");
  await page.keyboard.press("ArrowRight");
  await expect(last).toHaveText("R6: Spalte In Arbeit, Stelle 1 von 1.");
  await page.keyboard.press("Space");
  await expect(last).toContainText("R6 abgelegt in Spalte In Arbeit");
  // The announcement comes at once; the server has the new place a moment later.
  await expect.poll(async () => (await stored(account.api, id))["In Arbeit"]).toEqual(["R6"]);
});

test("a refused move puts the card back, says why and keeps the focus on its handle (review of phase 5)", async ({
  page,
  account,
}, testInfo) => {
  const { id } = await makeBoard(account.api, `Abgelehnt ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const cards = (name: string) =>
    board.getByRole("region", { name, exact: true }).getByRole("article");
  await expect(cards("Offen")).toHaveText([/Alpha/, /Beta/, /Gamma/]);

  // While Beta is in the hand, the owner archives the project elsewhere: the drop is refused.
  const handle = board.getByRole("button", { name: "Karte verschieben: Beta" });
  await pickUp(page, handle);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("status").filter({ hasText: "Beta" })).toContainText(
    "Spalte In Arbeit",
  );
  // The page learns of it a little later, as on a slow line: once it knows, there are no handles.
  const told = Promise.withResolvers<undefined>();
  await page.route(/\/api\/projects(\/[0-9a-f-]{36})?(\?.*)?$/, async (route) => {
    if (route.request().method() === "GET") await told.promise;
    await route.fallback();
  });
  expect((await account.api.post(`/api/projects/${id}/archive`)).status()).toBe(200);
  await page.keyboard.press("Space");

  await expect(
    page.getByRole("alert").filter({ hasText: "Das Projekt ist archiviert" }),
  ).toBeVisible();
  await expect(cards("Offen")).toHaveText([/Alpha/, /Beta/, /Gamma/]);
  await expect(cards("In Arbeit")).toHaveText([/Xenon/]);
  // The card was built anew at its old place; its handle has the focus again.
  await expect(handle).toBeFocused();
  told.resolve(undefined);
  await expect(handle).toHaveCount(0);
  expect((await account.api.post(`/api/projects/${id}/restore`)).status()).toBe(200);
});

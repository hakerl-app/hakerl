import type { Page } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { walkTo } from "../support/project-menu.js";
import { closeDetail, closeTask, detailRow, openDetail, taskPanel } from "../support/task.js";
import { choose } from "../support/select.js";

// B3 in the interface: quick entry, the inbox page and moving a task to a project.
// The test account is shared by the tests of a worker, so every check goes by this test's
// own titles, never by "the whole list".

test("a quick note lands in the inbox and moves on to a project (B3)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const phone = testInfo.project.name === "phone";
  const projectName = `Ziel ${tag}`;
  const created = await account.api.post("/api/projects", {
    data: { name: projectName, visibility: "PRIVATE" },
  });
  const { id: projectId } = (await created.json()) as { id: string };
  const nav = page.getByRole("navigation", { name: "Hauptmenü" });
  const menuButton = page.getByRole("button", { name: "Menü öffnen" });

  // Quick entry from the sidebar; on a phone the sidebar is the menu.
  await page.goto("/planned");
  if (phone) await menuButton.click();
  await nav.getByRole("button", { name: "Neue Aufgabe" }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Hauptmenü" })).toBeHidden();
  const field = dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" });
  await expect(field).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Typing and Enter is all it takes, as often as needed.
  await page.keyboard.type(`Notiz ${tag}`);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(
    `In „Meine Aufgaben“ gespeichert: Notiz ${tag}`,
  );
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await page.keyboard.type(`Zweite ${tag}`);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(
    `In „Meine Aufgaben“ gespeichert: Zweite ${tag}`,
  );
  const overflow = () => pageOverflow(page);
  expect(await overflow()).toBeLessThanOrEqual(0);

  // Escape closes; the focus returns to where the dialog came from.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    phone ? menuButton : nav.getByRole("button", { name: "Neue Aufgabe" }),
  ).toBeFocused();

  // The inbox lists both notes; the sidebar counts them.
  if (phone) await menuButton.click();
  await expect(
    nav.getByRole("link", { name: /^Meine Aufgaben\s*,\s*\d+ Aufgaben$/ }),
  ).toBeVisible();
  await nav.getByRole("link", { name: /^Meine Aufgaben/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: `Notiz ${tag}` })).toBeVisible();
  await expect(main.getByRole("link", { name: `Zweite ${tag}` })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await overflow()).toBeLessThanOrEqual(0);

  // In the task, the project is chosen: the note becomes a task of the project.
  await main.getByRole("link", { name: `Notiz ${tag}` }).click();
  await expect(taskPanel(page, `Notiz ${tag}`)).toBeVisible();
  // The top line names the place of the task (V32). A click on it opens the popup with the
  // choice of a project; the keyboard starts there.
  const place = page.getByRole("combobox", { name: "Projekt der Aufgabe" });
  await expect(place).toHaveCount(0);
  await expect(detailRow(page, "Projekt")).toContainText("Meine Aufgaben");
  const row = await openDetail(page, "Projekt");
  await expect(place).toBeFocused();
  await expect(place).toHaveText("Meine Aufgaben");
  // Choosing and moving are two steps; the keyboard can do both.
  const moveButton = row.getByRole("button", { name: "Verschieben" });
  await expect(moveButton).toBeDisabled();
  await choose(place, projectName);
  await expect(moveButton).toBeEnabled();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await moveButton.focus();
  await page.keyboard.press("Enter");
  // Moved: the popup is closed, the focus is back on the place, which names the project.
  await expect(place).toHaveCount(0);
  await expect(detailRow(page, "Projekt")).toBeFocused();
  await expect(detailRow(page, "Projekt")).toContainText(projectName);
  const again = await openDetail(page, "Projekt");
  await expect(again.getByRole("link", { name: `Zum Projekt ${projectName}` })).toBeVisible();
  await closeDetail(page, "Projekt");
  await expectNoAccessibilityViolations(page);

  // The panel closes onto the inbox: it has let go of the note and keeps the other one.
  await closeTask(page);
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(main.getByRole("link", { name: `Zweite ${tag}` })).toBeVisible();
  await expect(main.getByText(`Notiz ${tag}`)).toHaveCount(0);

  // The note is a task of the project now.
  await page.goto(`/projects/${projectId}`);
  await expect(main.getByRole("link", { name: `Notiz ${tag}` })).toBeVisible();
});

test("the inbox is no project: its project address leads to the inbox page (B3)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const inbox = (await (await account.api.get("/api/inbox")).json()) as { id: string };
  await account.api.post(`/api/projects/${inbox.id}/tasks`, { data: { title: `Lose ${tag}` } });

  await page.goto(`/projects/${inbox.id}`);
  await expect(page).toHaveURL(/\/inbox$/);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: `Lose ${tag}` })).toBeVisible();
  await expect(main.getByRole("heading", { name: "Freigabe" })).toHaveCount(0);

  // The inbox is not listed among the projects, and the way back from a task leads here too.
  if (testInfo.project.name === "phone") {
    await page.getByRole("button", { name: "Menü öffnen" }).click();
  }
  const nav = page.getByRole("navigation", { name: "Hauptmenü" });
  await expect(nav.getByRole("link", { name: /^Meine Aufgaben/ })).toHaveCount(1);
  if (testInfo.project.name === "phone") await page.keyboard.press("Escape");
  await main.getByRole("link", { name: `Lose ${tag}` }).click();
  await closeTask(page);
  await expect(page).toHaveURL(/\/inbox$/);
});

test("a new task goes where it is opened: into the open project, else into the inbox (U3)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const phone = testInfo.project.name === "phone";
  const projectName = `Wohin ${tag}`;
  const created = await account.api.post("/api/projects", {
    data: { name: projectName, visibility: "PRIVATE" },
  });
  const { id: projectId } = (await created.json()) as { id: string };
  // Two columns: the new task goes to the end of the first one.
  await account.api.post(`/api/projects/${projectId}/columns`, { data: { name: "Später" } });
  await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title: `Erste ${tag}` } });
  const nav = page.getByRole("navigation", { name: "Hauptmenü" });
  const open = async () => {
    if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
    await nav.getByRole("button", { name: "Neue Aufgabe" }).click();
  };
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  const where = dialog.getByRole("combobox", { name: "Wohin" });

  // In the project: it is the suggested target, and the hint names it.
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByRole("heading", { level: 1, name: projectName })).toBeVisible();
  await open();
  await expect(where).toHaveAttribute("data-value", projectId);
  await expect(dialog.getByText(`Die Aufgabe kommt in „${projectName}“.`)).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.keyboard.type(`Zweite ${tag}`);
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(
    `In „${projectName}“ gespeichert: Zweite ${tag}`,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // The task stands in the first column, after what was there.
  const first = page.getByRole("group", { name: "Board" }).getByRole("region").first();
  await expect(first.getByRole("article")).toHaveText([
    new RegExp(`Erste ${tag}`),
    new RegExp(`Zweite ${tag}`),
  ]);

  // From "Mein Tag": the inbox is suggested; another target is chosen by keyboard.
  await page.goto("/my-day");
  await open();
  await expect(where).toHaveAttribute("data-value", "");
  await expect(dialog.getByText(/kommt in „Meine Aufgaben“/)).toBeVisible();
  await choose(where, projectName);
  // The list has closed and given the focus back to "Wohin"; only then into the title, so
  // that Enter reaches the field and does not open the list again.
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(where).toHaveAttribute("data-value", projectId);
  const titleField = dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" });
  await titleField.fill(`Dritte ${tag}`);
  await titleField.press("Enter");
  await expect(dialog.getByRole("status")).toHaveText(
    `In „${projectName}“ gespeichert: Dritte ${tag}`,
  );
  // The link leads there.
  await dialog.getByRole("link", { name: "Dorthin" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(page.getByRole("article").filter({ hasText: `Dritte ${tag}` })).toBeVisible();
});

test("a task moves from the inbox into a project with two clicks, without being opened (U3)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const projectName = `Ablage ${tag}`;
  const created = await account.api.post("/api/projects", {
    data: { name: projectName, visibility: "PRIVATE" },
  });
  const { id: projectId } = (await created.json()) as { id: string };
  const inbox = (await (await account.api.get("/api/inbox")).json()) as { id: string };
  for (const title of [`Eins ${tag}`, `Zwei ${tag}`, `Drei ${tag}`]) {
    await account.api.post(`/api/projects/${inbox.id}/tasks`, { data: { title } });
  }
  interface Board {
    columns: { id: string; name: string }[];
    tasks: { title: string; columnId: string; position: number }[];
  }
  const titlesIn = async (id: string) =>
    ((await (await account.api.get(`/api/projects/${id}/board`)).json()) as Board).tasks
      .filter((task) => task.title.endsWith(tag))
      .sort((a, b) => a.position - b.position)
      .map((task) => task.title);

  await page.goto("/inbox");
  const main = page.getByRole("main");
  const move = (title: string) =>
    main.getByRole("button", {
      name: `In Projekt oder Liste verschieben: ${title}`,
      exact: true,
    });
  const menu = page.getByRole("menu");
  const target = menu.getByRole("menuitem", { name: projectName, exact: true });
  const said = main.getByRole("status").filter({ hasText: "ist jetzt in" });

  if (testInfo.project.name === "phone") {
    // On a phone "Verschieben" stands in the menu of the row (V54).
    const row = main.getByRole("listitem").filter({ hasText: `Eins ${tag}` });
    await row.getByRole("button", { name: `Menü der Aufgabe: Eins ${tag}` }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "Verschieben" }).click();
    await expect(target).toBeVisible();
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await target.click();
    await expect(said).toHaveText(`„Eins ${tag}“ ist jetzt in „${projectName}“.`);
    await expect(page).toHaveURL(/\/inbox$/);
    expect(await titlesIn(projectId)).toEqual([`Eins ${tag}`]);
    expect(await titlesIn(inbox.id)).toEqual([`Zwei ${tag}`, `Drei ${tag}`]);
    return;
  }

  // First click: the menu with the targets.
  await move(`Eins ${tag}`).click();
  await expect(target).toBeVisible();
  await expect(menu.getByText("Verschieben nach")).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  // Second click: the task is in the project. The page is still the inbox.
  await target.click();
  await expect(main.getByRole("link", { name: `Eins ${tag}` })).toHaveCount(0);
  await expect(said).toHaveText(`„Eins ${tag}“ ist jetzt in „${projectName}“.`);
  await expect(page).toHaveURL(/\/inbox$/);
  expect(await titlesIn(projectId)).toEqual([`Eins ${tag}`]);
  // The row that took the place has the focus, on the same button.
  await expect(move(`Zwei ${tag}`)).toBeFocused();

  // By keyboard: Enter opens the menu, the arrows only walk it, Enter on an entry moves.
  // The mouse goes out of the way first: it still rests where the menu was clicked, and a
  // menu that scrolls under a resting mouse gives the focus to the entry below it.
  await page.mouse.move(0, 0);
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  expect(await titlesIn(inbox.id)).toEqual([`Zwei ${tag}`, `Drei ${tag}`]);
  // With the arrow keys to the target, as a keyboard user goes: the account may hold other
  // projects, which stand in the menu as well.
  await page.keyboard.press("Home");
  await walkTo(page, menu, projectName);
  await expect(menu).toHaveCount(0);
  await expect(main.getByRole("link", { name: `Zwei ${tag}` })).toHaveCount(0);
  await expect(move(`Drei ${tag}`)).toBeFocused();
  await expect(said).toHaveText(`„Zwei ${tag}“ ist jetzt in „${projectName}“.`);
  expect(await titlesIn(inbox.id)).toEqual([`Drei ${tag}`]);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Escape closes the menu without moving and gives the focus back to the button.
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(move(`Drei ${tag}`)).toBeFocused();
  expect(await titlesIn(inbox.id)).toEqual([`Drei ${tag}`]);

  // The words lead to the project: both tasks stand at the end of its first column.
  await main.getByRole("link", { name: "Dorthin" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  const first = page.getByRole("region", { name: "Offen", exact: true });
  await expect(first.getByRole("article")).toHaveText([
    new RegExp(`Eins ${tag}`),
    new RegExp(`Zwei ${tag}`),
  ]);
});

/** How far the page is wider than the window; more than zero means it scrolls sideways. */
function overflow(page: Page): Promise<number> {
  return pageOverflow(page);
}

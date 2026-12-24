import type { APIRequestContext } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { openProjectMenu } from "../support/project-menu.js";

// C5 in the interface: a project is archived and restored, and copied as a starting point.

interface Board {
  columns: { id: string; name: string }[];
}

/** A project with two columns and three tasks; one of them is due, so it shows in "Geplant". */
async function makeProject(api: APIRequestContext, name: string, tag: string) {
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
    [`Termin ${tag}`, "Offen", { due: { date: "2031-05-05", time: null }, priority: "HIGH" }],
    [`Zweite ${tag}`, "Offen", {}],
    [`Dritte ${tag}`, "In Arbeit", {}],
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

test("a project is archived, can only be read, and comes back from the archive (C5)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const name = `Archivprojekt ${tag}`;
  const id = await makeProject(account.api, name, tag);
  const banner = page.getByText("Dieses Projekt ist archiviert. Es lässt sich nur lesen.");

  await page.goto("/planned");
  await expect(page.getByRole("link", { name: new RegExp(`Termin ${tag}`) })).toBeVisible();

  await page.goto(`/projects/${id}`);
  // Archiving is in the menu of the project (U4) and asks once more. By keyboard: the
  // question opens with the focus on "Abbrechen", the safe answer.
  const menu = await openProjectMenu(page);
  // On the phone the menu is taller than the screen: it stays within the screen and scrolls,
  // so its last entries can be reached.
  const box = await menu.boundingBox();
  // One pixel for rounding.
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
    (page.viewportSize()?.height ?? 0) + 1,
  );
  await menu.getByRole("menuitem", { name: "Projekt archivieren" }).click();
  const question = page.getByRole("alertdialog", { name: `„${name}“ archivieren?` });
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await page.keyboard.press("Tab");
  await expect(question.getByRole("button", { name: "Wirklich archivieren" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(banner).toBeVisible();
  // The notice has the focus: the button that archived is gone.
  await expect(page.locator("div[tabindex='-1']").filter({ has: banner })).toBeFocused();
  const archivedMenu = await openProjectMenu(page);
  await expect(archivedMenu.getByRole("menuitem", { name: "Kopieren …" })).toBeVisible();
  await expect(archivedMenu.getByRole("menuitem", { name: "Projekt archivieren" })).toHaveCount(0);
  await expect(archivedMenu.getByRole("menuitem", { name: "Papierkorb" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(archivedMenu).toHaveCount(0);
  // Read only: no handles, no fields for new tasks.
  await expect(page.getByRole("article").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Karte verschieben/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Aufgabe in .* anlegen$/ })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: /^Neue Aufgabe in/ })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Its tasks are out of the views across projects.
  await page.goto("/planned");
  await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`Termin ${tag}`) })).toHaveCount(0);

  // The archive lists it; from there it opens for reading.
  await page.goto("/projects/archived");
  const entry = page.getByRole("main").getByRole("link", { name });
  await expect(entry).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await entry.click();
  await expect(banner).toBeVisible();
  await page.getByRole("link", { name: new RegExp(`Termin ${tag}`) }).click();
  await expect(
    page.getByText("Das Projekt ist archiviert. Die Aufgabe lässt sich nur lesen."),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Erledigt", exact: true })).toBeDisabled();

  // Back in the project, the owner restores it: everything works again.
  await page.goto(`/projects/${id}`);
  await page.getByRole("button", { name: "Wiederherstellen" }).click();
  await expect(page.getByText(`„${name}“ ist wiederhergestellt.`)).toBeVisible();
  await expect(banner).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Karte verschieben/ })).toHaveCount(3);
  await page.goto("/planned");
  await expect(page.getByRole("link", { name: new RegExp(`Termin ${tag}`) })).toBeVisible();
  // Not in the archive any more: neither in what the server lists nor on the page. (The
  // sidebar lists the project again, so the check looks at the content of the page only.)
  const answer = page.waitForResponse((response) =>
    response.url().endsWith("/api/projects?archived=true"),
  );
  await page.goto("/projects/archived");
  const listed = (await (await answer).json()) as { name: string }[];
  expect(listed.map((project) => project.name)).not.toContain(name);
  await expect(
    page.getByRole("heading", { name: "Archivierte Projekte und Listen" }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("main").getByRole("link", { name })).toHaveCount(0);
});

test("a project is copied with its columns and tasks (C5)", async ({ page, account }, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const id = await makeProject(account.api, `Vorlage ${tag}`, tag);
  await page.goto(`/projects/${id}`);

  const open = page
    .getByRole("banner")
    .getByRole("button", { name: "Menü des Projekts", exact: true });
  await (await openProjectMenu(page)).getByRole("menuitem", { name: "Kopieren …" }).click();
  const dialog = page.getByRole("dialog", { name: "Kopie anlegen" });
  const field = dialog.getByRole("textbox", { name: "Name der Kopie" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(`Kopie von Vorlage ${tag}`);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Escape closes and gives the focus back.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();

  // By keyboard: the menu opens with Enter, Enter on an entry chooses it. Then type the name
  // over the suggestion, take the due dates along, send.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.getByRole("menuitem", { name: "Kopieren …" }).focus();
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.type(`Neues Projekt ${tag}`);
  await dialog
    .getByRole("checkbox", { name: "Fälligkeiten und Wiederholungen übernehmen" })
    .check();
  await page.keyboard.press("Enter");

  // The copy opens: another address, the same columns and cards, all open.
  await expect(page).not.toHaveURL(new RegExp(id));
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Neues Projekt ${tag}`);
  const board = page.getByRole("group", { name: "Board" });
  const cards = (column: string) =>
    board.getByRole("region", { name: column, exact: true }).getByRole("article");
  await expect(cards("Offen")).toHaveText([
    new RegExp(`Termin ${tag}`),
    new RegExp(`Zweite ${tag}`),
  ]);
  await expect(cards("In Arbeit")).toHaveText([new RegExp(`Dritte ${tag}`)]);
  // The due date came along, the priority too.
  await expect(cards("Offen").first()).toContainText("Priorität: Hoch");
  await expect(cards("Offen").first()).toContainText("5. Mai 2031");
  // The copy can be worked on; the original is untouched and still there.
  await expect(board.getByRole("button", { name: /^Karte verschieben/ })).toHaveCount(3);
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Vorlage ${tag}`);
  await expect(page.getByRole("article")).toHaveCount(3);
});

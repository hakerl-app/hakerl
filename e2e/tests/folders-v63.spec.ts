import type { Locator, Page } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";

// V63: into a folder without detours. The menu of a folder in the sidebar ("Neues Projekt
// hier", "Neue Liste hier"), the field "Ordner" when creating, dragging a project onto a folder
// with the mouse, and "In Ordner verschieben" in the menu of a project; an empty folder shows
// the way. Folders stay personal: apps/api/test/folders.http.spec.ts.

/** The row of a folder in the sidebar, with what lies in it. */
const folderIn = (nav: Locator, page: Page, name: string) =>
  nav.locator("li", { has: page.getByRole("button", { name: `Ordner ${name}`, exact: true }) });

test("projects and lists go right into a folder in the sidebar (V63)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the sidebar with a mouse; the phone below");
  test.setTimeout(120_000);
  const tag = String(Date.now() % 1_000_000);
  const name = `Fruit ${tag}`;
  await account.api.post("/api/folders", { data: { name } });
  await page.goto("/my-day");
  const nav = page.getByRole("navigation", { name: "Hauptmenü" });
  const fruit = folderIn(nav, page, name);

  // Empty, the folder says how to fill it; its menu leads to a new project right in it.
  await fruit.getByRole("button", { name: "Projekt oder Liste anlegen" }).click();
  await expect(page.getByRole("menuitem", { name: "Neues Projekt hier" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.getByRole("menuitem", { name: "Neues Projekt hier" }).click();
  await expect(page.getByRole("combobox", { name: "Ordner" })).toHaveText(name);
  await page.getByRole("textbox", { name: "Name des Projekts" }).fill(`Äpfel ${tag}`);
  await page.getByRole("button", { name: "Projekt anlegen" }).click();
  await expect(fruit.getByRole("link", { name: `Äpfel ${tag}` })).toBeVisible();

  // The same for a list, from the menu "…" of the folder.
  await fruit.getByRole("button", { name: `Menü des Ordners ${name}` }).click();
  await page.getByRole("menuitem", { name: "Neue Liste hier" }).click();
  await page.getByRole("textbox", { name: "Name der Liste" }).fill(`Birnen ${tag}`);
  await page.getByRole("button", { name: "Liste anlegen" }).click();
  await expect(fruit.getByRole("link", { name: `Birnen ${tag}` })).toBeVisible();

  // On the page of a new project, the menu of the folder chooses it in the field.
  await page.goto("/projects/new");
  await expect(page.getByRole("combobox", { name: "Ordner" })).toHaveText("Kein Ordner");
  await fruit.getByRole("button", { name: `Menü des Ordners ${name}` }).click();
  await page.getByRole("menuitem", { name: "Neues Projekt hier" }).click();
  await expect(page.getByRole("combobox", { name: "Ordner" })).toHaveText(name);

  // The field "Ordner" on the page of a new project.
  await page.goto("/projects/new");
  await choose(page.getByRole("combobox", { name: "Ordner" }), name);
  await page.getByRole("textbox", { name: "Name des Projekts" }).fill(`Kirschen ${tag}`);
  await page.getByRole("button", { name: "Projekt anlegen" }).click();
  await expect(fruit.getByRole("link", { name: `Kirschen ${tag}` })).toBeVisible();

  // Dragged onto the folder with the mouse.
  await account.api.post("/api/projects", {
    data: { name: `0 Pflaumen ${tag}`, visibility: "PRIVATE" },
  });
  await page.goto("/my-day");
  // A name sorted first among the projects in no folder: right below the folder, both in
  // sight. In a long sidebar the browser would have to scroll while dragging.
  await nav
    .getByRole("link", { name: `0 Pflaumen ${tag}` })
    .dragTo(fruit.getByRole("button", { name: `Ordner ${name}`, exact: true }));
  await expect(fruit.getByRole("link", { name: `0 Pflaumen ${tag}` })).toBeVisible();
  await expect(page.getByText(`„0 Pflaumen ${tag}“ liegt jetzt in „${name}“.`)).toBeVisible();
  // The drag followed no link.
  await expect(page).toHaveURL(/\/my-day$/);

  // With the keyboard: "In Ordner verschieben" in the menu of the project.
  const { id: other } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Quitten ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  await page.goto(`/projects/${other}`);
  await page.getByRole("button", { name: "Menü des Projekts" }).click();
  await page.getByRole("menuitem", { name: "In Ordner verschieben" }).click();
  const dialog = page.getByRole("dialog", { name: `„Quitten ${tag}“ in einen Ordner verschieben` });
  await choose(dialog.getByRole("combobox", { name: "Ordner" }), name);
  await dialog.getByRole("button", { name: "Verschieben" }).click();
  await expect(fruit.getByRole("link", { name: `Quitten ${tag}` })).toBeVisible();
});

test("on a phone: an empty folder on the page of projects, and moving from the menu (V63)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the page of all projects, as on a phone");
  const tag = String(Date.now() % 1_000_000);
  const name = `Gemüse ${tag}`;
  await account.api.post("/api/folders", { data: { name } });
  await page.goto("/projects");
  const section = page.getByRole("region", { name: new RegExp(`${name}$`) });
  await section.getByRole("button", { name: "Projekt oder Liste anlegen" }).click();
  await page.getByRole("menuitem", { name: "Neue Liste hier" }).click();
  await page.getByRole("textbox", { name: "Name der Liste" }).fill(`Karotten ${tag}`);
  await page.getByRole("button", { name: "Liste anlegen" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.goto("/projects");
  await expect(section.getByRole("link", { name: new RegExp(`^Karotten ${tag}`) })).toBeVisible();

  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Lauch ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  await page.goto(`/projects/${id}`);
  await page.getByRole("button", { name: "Menü des Projekts" }).click();
  await page.getByRole("menuitem", { name: "In Ordner verschieben" }).click();
  const dialog = page.getByRole("dialog", { name: `„Lauch ${tag}“ in einen Ordner verschieben` });
  await choose(dialog.getByRole("combobox", { name: "Ordner" }), name);
  await dialog.getByRole("button", { name: "Verschieben" }).click();
  await expect(page.getByText(`„Lauch ${tag}“ liegt jetzt in „${name}“.`)).toBeVisible();
  await page.goto("/projects");
  await expect(section.getByRole("link", { name: new RegExp(`^Lauch ${tag}`) })).toBeVisible();
});

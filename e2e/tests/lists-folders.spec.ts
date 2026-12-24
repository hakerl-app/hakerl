import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { openProjectSettings } from "../support/project-menu.js";
import { choose } from "../support/select.js";

// B5 and B6 in the interface: lists, the user's own folders, and a list used together.
// The test account is shared by the tests of a worker, so every check goes by this test's
// own names.

test("a list is created, kept in a folder and shared with a person (B5, B6)", async ({
  page,
  playwright,
  baseURL,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const phone = testInfo.project.name === "phone";
  const listName = `Einkauf ${tag}`;
  const folderName = `Privat ${tag}`;
  const nav = page.getByRole("navigation", { name: "Hauptmenü" });
  const openMenu = async () => {
    if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  };
  const closeMenu = async () => {
    if (phone) await page.keyboard.press("Escape");
  };

  // A new list starts from the plus next to "Projekte und Listen" (U9): the kind is chosen,
  // private at first. Under the heading stand only folders, projects and lists.
  await page.goto("/planned");
  await openMenu();
  const section = nav.getByRole("region", { name: "Projekte und Listen" });
  for (const gone of ["Neues Projekt", "Neue Liste", "Ordner", "Archivierte Projekte"]) {
    await expect(section.getByRole("link", { name: gone, exact: true })).toHaveCount(0);
  }
  // By keyboard: Enter opens the menu, the arrow walks it, Enter follows the entry.
  const plus = section.getByRole("button", { name: "Neu", exact: true });
  await plus.focus();
  await page.keyboard.press("Enter");
  const plusMenu = page.getByRole("menu");
  // Only what creates something (V22); arranging and the archive are on "Projekte und Listen".
  await expect(plusMenu.getByRole("menuitem")).toHaveText([
    "Neues Projekt",
    "Neue Liste",
    "Neuer Ordner",
  ]);
  await expect(section.getByRole("link", { name: "Projekte und Listen" })).toHaveAttribute(
    "href",
    "/projects",
  );
  await expect(plusMenu.getByRole("menuitem", { name: "Neues Projekt" })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.keyboard.press("ArrowDown");
  await expect(plusMenu.getByRole("menuitem", { name: "Neue Liste" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(plusMenu).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Neue Liste" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Liste/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^Privat/ })).toBeChecked();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.getByLabel("Name der Liste").fill(listName);
  await page.getByRole("button", { name: "Liste anlegen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: listName })).toBeVisible();
  const listId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const main = page.getByRole("main");
  // The details of the list are in its settings, reached from its menu (U4).
  await openProjectSettings(page, "Menü der Liste");
  await expect(
    main.getByText("Art", { exact: true }).locator("xpath=following-sibling::dd[1]"),
  ).toHaveText("Liste");

  // A folder of one's own.
  await main.getByRole("link", { name: "Ordner verwalten" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ordner" })).toBeVisible();
  // The list comes first (V12): no form is open; a folder is created in a dialog.
  await expect(main.getByRole("textbox")).toHaveCount(0);
  await main.getByRole("button", { name: "Ordner anlegen" }).click();
  const folderDialog = page.getByRole("dialog", { name: "Ordner anlegen" });
  await expect(folderDialog.getByRole("textbox", { name: "Name des neuen Ordners" })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.keyboard.type(`${folderName} alt`);
  await page.keyboard.press("Enter");
  await expect(folderDialog).toHaveCount(0);
  // Renamed right in its row: a click, the new name, Enter.
  await main.getByRole("button", { name: `Name ändern: ${folderName} alt` }).click();
  await expect(
    main.getByRole("textbox", { name: `Name des Ordners ${folderName} alt` }),
  ).toBeFocused();
  await page.keyboard.type(folderName);
  await page.keyboard.press("Enter");
  await expect(
    main.getByRole("button", { name: `Name ändern: ${folderName}`, exact: true }),
  ).toBeFocused();
  // Moving and deleting stand in the menu of the row.
  await main.getByRole("button", { name: `Menü für ${folderName}`, exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/Nach oben/, /Nach unten/, /Löschen/]);
  await page.keyboard.press("Escape");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  const overflow = () => pageOverflow(page);
  expect(await overflow()).toBeLessThanOrEqual(0);

  // The list goes into the folder, in the settings of the list.
  await page.goto(`/projects/${listId}/settings`);
  await choose(main.getByRole("combobox", { name: "Ordner dieses Eintrags" }), folderName);
  await expect(main.getByRole("combobox", { name: "Ordner dieses Eintrags" })).toHaveText(
    folderName,
  );

  // The menu shows the folder with the list in it; closing it hides the list, also after a
  // reload, because the account remembers it.
  await openMenu();
  const folderButton = nav.getByRole("button", { name: `Ordner ${folderName}` });
  await expect(folderButton).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: listName })).toBeVisible();
  if (phone) {
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
  }
  await folderButton.click();
  await expect(folderButton).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("link", { name: listName })).toBeHidden();
  await page.reload();
  await openMenu();
  await expect(nav.getByRole("button", { name: `Ordner ${folderName}` })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await nav.getByRole("button", { name: `Ordner ${folderName}` }).click();
  await expect(nav.getByRole("link", { name: listName })).toBeVisible();
  await closeMenu();

  // Used together (B6): shared with Max for editing, Max adds an item, it shows up here.
  const addPerson = page.getByRole("group", { name: "Person hinzufügen" });
  await choose(addPerson.getByLabel("Person", { exact: true }), "Max Steiner");
  await choose(addPerson.getByLabel("Rolle"), "Bearbeiten");
  await addPerson.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(page.getByRole("combobox", { name: "Rolle von Max Steiner" })).toHaveAttribute(
    "data-value",
    "EDIT",
  );

  const max: APIRequestContext = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  const seen = (
    (await (await max.get("/api/projects")).json()) as { id: string; kind: string; role: string }[]
  ).find((entry) => entry.id === listId);
  expect(seen).toMatchObject({ kind: "LIST", role: "EDIT" });
  expect(
    (await max.post(`/api/projects/${listId}/tasks`, { data: { title: `Milch ${tag}` } })).status(),
  ).toBe(201);
  // The folder is personal: Max has none of it.
  const maxFolders = (await (await max.get("/api/folders")).json()) as { name: string }[];
  expect(maxFolders.map((entry) => entry.name)).not.toContain(folderName);
  await max.dispose();

  await page.goto(`/projects/${listId}`);
  await expect(main.getByRole("link", { name: `Milch ${tag}` })).toBeVisible();

  // Deleting the folder keeps the list; it stands in no folder then.
  await page.goto("/folders");
  await main.getByRole("button", { name: `Menü für ${folderName}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Löschen" }).click();
  const question = page.getByRole("alertdialog", { name: `Ordner „${folderName}“ löschen?` });
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await question.getByRole("button", { name: "Löschen" }).click();
  await expect(question).toHaveCount(0);
  await expect(
    main.getByRole("button", { name: `Name ändern: ${folderName}`, exact: true }),
  ).toHaveCount(0);
  await openMenu();
  await expect(nav.getByRole("button", { name: `Ordner ${folderName}` })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: listName })).toBeVisible();
});

test("a folder is filled on the page Ordner, without leaving it (U10)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const phone = testInfo.project.name === "phone";
  const folderName = `Kunden ${tag}`;
  const names = [`Alpha ${tag}`, `Beta ${tag}`, `Gamma ${tag}`];
  for (const [index, name] of names.entries()) {
    const created = await account.api.post("/api/projects", {
      data: { name, visibility: "PRIVATE", kind: index === 2 ? "LIST" : "PROJECT" },
    });
    expect(created.status()).toBe(201);
  }
  expect((await account.api.post("/api/folders", { data: { name: folderName } })).status()).toBe(
    201,
  );

  await page.goto("/folders");
  const main = page.getByRole("main");
  const toggle = main.getByRole("button", {
    name: `Einträge von ${folderName} wählen, 0 Einträge`,
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // By keyboard: open the entries, then tick the three boxes.
  await toggle.focus();
  await page.keyboard.press("Enter");
  // The boxes stand in a popup at the row (V12); on a phone it is a sheet from the bottom.
  const entries = page.getByRole("group", { name: `In „${folderName}“ liegen` });
  await expect(entries).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  for (const name of names) {
    const box = entries.getByRole("checkbox", { name: new RegExp(`^${name}`) });
    await box.focus();
    await page.keyboard.press("Space");
    // Checked means: the server has it. The focus stays on the box.
    await expect(box).toBeChecked();
    await expect(box).toBeFocused();
  }
  // Escape closes the popup; the row counts what lies in the folder.
  await page.keyboard.press("Escape");
  await expect(entries).toHaveCount(0);
  const filled = main.getByRole("button", {
    name: `Einträge von ${folderName} wählen, 3 Einträge`,
  });
  await expect(filled).toBeFocused();
  await expect(page).toHaveURL(/\/folders$/);

  // The sidebar shows them in the folder.
  if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  const nav = page.getByRole("navigation", { name: "Hauptmenü" });
  const folder = nav.getByRole("listitem").filter({
    has: page.getByRole("button", { name: `Ordner ${folderName}` }),
  });
  await expect(folder.getByRole("link")).toHaveText(names);
  if (phone) await page.keyboard.press("Escape");

  // Taking one out again works the same way.
  // The box shows the stored state, so it changes only once the server has answered.
  await filled.click();
  const second = entries.getByRole("checkbox", { name: new RegExp(`^${names[1] ?? ""}`) });
  await second.click();
  await expect(second).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(
    main.getByRole("button", { name: `Einträge von ${folderName} wählen, 2 Einträge` }),
  ).toBeVisible();
});

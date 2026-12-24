import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { ADMIN, CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { openProjectMenu } from "../support/project-menu.js";
import { closeTask, trashTask } from "../support/task.js";

// Acceptance of Phase 2 (plan): deleted tasks can be restored for 30 days (A13).
// Also: done tasks go to the archive and come back.

test("a deleted task is restored from the trash with all its parts (A13)", async ({
  page,
  account,
  playwright,
  baseURL,
}, testInfo) => {
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const created = await account.api.post("/api/projects", {
    data: { name: `Papierkorb ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string; name: string };
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: maxId, role: "READ" }] },
  });
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Router tauschen" },
    })
  ).json()) as { id: string };
  await account.api.post(`/api/tasks/${task.id}/subtasks`, { data: { title: "Gerät bestellen" } });
  await account.api.post(`/api/tasks/${task.id}/comments`, { data: { body: "Ist bestellt." } });

  // The sidebar lists the project by its name; the links meant here are in the page itself.

  // Delete in the task view; the task leaves the list.
  await page.goto(`/tasks/${task.id}`);
  await trashTask(page);
  await expect(page).toHaveURL(new RegExp(`/projects/${project.id}$`));
  await expect(page.getByText("Dieses Projekt hat noch keine Aufgaben.")).toBeVisible();

  // The trash names the day of deletion and the day the task goes for good: 30 days later.
  // The way to the trash is in the menu of the project (U4), here by keyboard.
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Menü des Projekts", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Papierkorb" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Papierkorb" })).toBeVisible();
  await expect(page).toHaveTitle("Papierkorb – Hakerl");
  const day = new Intl.DateTimeFormat("de", { dateStyle: "medium", timeZone: "Europe/Vienna" });
  const row = page.getByRole("listitem").filter({ hasText: "Router tauschen" });
  await expect(row).toContainText(`Gelöscht am ${day.format(new Date())}`);
  await expect(row).toContainText(
    `wird am ${day.format(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000))} endgültig gelöscht`,
  );
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // A reader and a stranger get nothing from the trash.
  const options = { ...(baseURL ? { baseURL } : {}), extraHTTPHeaders: CSRF };
  for (const [person, status] of [
    [MEMBER, 403],
    [ADMIN, 404],
  ] as const) {
    const other = await playwright.request.newContext({
      ...options,
      storageState: { cookies: [], origins: [] },
    });
    expect((await other.post("/api/auth/login", { data: person })).status()).toBe(200);
    expect((await other.get(`/api/projects/${project.id}/trash`)).status()).toBe(status);
    expect((await other.post(`/api/tasks/${task.id}/restore`)).status()).toBe(status);
    await other.dispose();
  }

  // Restore: the task is back in the list with its checklist and its comment.
  await row.getByRole("button", { name: "Wiederherstellen: Router tauschen" }).click();
  await expect(page.getByRole("heading", { name: "Der Papierkorb ist leer" })).toBeVisible();
  await page.getByRole("link", { name: /^Zurück zu Papierkorb/ }).click();
  const restored = page.getByRole("listitem").filter({ hasText: "Router tauschen" });
  await expect(restored.getByText("0 von 1 erledigt")).toBeAttached();
  await expect(restored.getByText("1 Kommentar")).toBeAttached();

  // Deleting for good needs the owner and a second step; then nothing can be restored.
  await account.api.delete(`/api/tasks/${task.id}`);
  await page.goto(`/projects/${project.id}/trash`);
  await page.getByRole("button", { name: "Endgültig löschen: Router tauschen" }).click();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.getByRole("button", { name: "Wirklich endgültig löschen" }).click();
  await expect(page.getByRole("heading", { name: "Der Papierkorb ist leer" })).toBeVisible();
  expect((await account.api.post(`/api/tasks/${task.id}/restore`)).status()).toBe(404);
});

test("done tasks go to the archive and come back (A13)", async ({ page, account }, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Archiv ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  for (const title of ["Zertifikat verlängern", "Firewall prüfen", "Noch offen"]) {
    await account.api.post(`/api/projects/${project.id}/tasks`, { data: { title } });
  }

  await page.goto(`/projects/${project.id}`);
  // Nothing is done yet, so there is nothing to archive.
  await expect(page.getByRole("link", { name: "Noch offen" })).toBeVisible();
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole("menuitem", { name: "Archiv", exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Erledigte archivieren" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The check marks show the stored state, so "checked" means: the server has it.
  for (const title of ["Zertifikat verlängern", "Firewall prüfen"]) {
    const done = page.getByRole("checkbox", { name: `Erledigt: ${title}` });
    await done.click();
    await expect(done).toBeChecked();
  }
  await (
    await openProjectMenu(page)
  )
    .getByRole("menuitem", { name: "Erledigte archivieren" })
    .click();
  await expect(page.getByText("2 Aufgaben liegen jetzt im Archiv.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Zertifikat verlängern" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Noch offen" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The archive keeps the tasks readable.
  await (
    await openProjectMenu(page)
  )
    .getByRole("menuitem", { name: "Archiv", exact: true })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Archiv" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Firewall prüfen" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.getByRole("link", { name: "Zertifikat verlängern" }).click();
  await expect(page.getByText("Diese Aufgabe liegt im Archiv.")).toBeVisible();
  await expectNoAccessibilityViolations(page);

  // Reopening a task takes it out of the archive: it is back in the list.
  await page.getByRole("checkbox", { name: "Erledigt", exact: true }).click();
  await expect(page.getByText("Diese Aufgabe liegt im Archiv.")).toHaveCount(0);
  // The panel closes onto the archive, which has let go of the task; the list has it again.
  await closeTask(page);
  await expect(page.getByRole("link", { name: "Zertifikat verlängern" })).toHaveCount(0);
  await page.getByRole("link", { name: /^Zurück zu/ }).click();
  await expect(page.getByRole("link", { name: "Zertifikat verlängern" })).toBeVisible();

  // The other one comes back with the button in the archive and stays done.
  await (
    await openProjectMenu(page)
  )
    .getByRole("menuitem", { name: "Archiv", exact: true })
    .click();
  await page.getByRole("button", { name: "Aus dem Archiv holen: Firewall prüfen" }).click();
  await expect(page.getByRole("heading", { name: "Das Archiv ist leer" })).toBeVisible();
  await page.getByRole("link", { name: /^Zurück zu/ }).click();
  await expect(page.getByRole("checkbox", { name: "Erledigt: Firewall prüfen" })).toBeChecked();

  // A single done task is archived from its own view.
  await page.getByRole("link", { name: "Firewall prüfen" }).click();
  // Exactly this name: the project page has "Erledigte archivieren" and "Projekt archivieren".
  // "Archivieren" is an entry of the menu of the task (V32).
  await page.getByRole("button", { name: "Menü der Aufgabe" }).click();
  await page.getByRole("menuitem", { name: "Archivieren", exact: true }).click();
  await expect(page.getByText("Diese Aufgabe liegt im Archiv.")).toBeVisible();
});

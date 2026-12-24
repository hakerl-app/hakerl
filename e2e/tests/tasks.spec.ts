import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { expectedColours, expectedLabelColours } from "../support/theme.js";
import { clearDate } from "../support/date.js";
import {
  closeDetail,
  detailRow,
  dueField,
  openDetail,
  projectLink,
  setDue,
  taskPanel,
  trashTask,
} from "../support/task.js";
import { expectColumns } from "../support/board.js";
import { choose } from "../support/select.js";
import { chooseView } from "../support/project-menu.js";

// A1 in the interface: create, check off, edit and trash a task.

test("a task is created, checked off, described with formatting and moved to the trash", async ({
  page,
  account,
}, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Aufgaben ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string; name: string };

  // A new project opens as a board with its three columns, and says that it is empty.
  await page.goto(`/projects/${project.id}`);
  const board = page.getByRole("group", { name: "Board" });
  const phone = testInfo.project.name === "phone";
  await expectColumns(page, ["Offen", "In Arbeit", "Erledigt"]);
  await expect(page.getByText("Dieses Projekt hat noch keine Aufgaben.")).toBeVisible();

  // Add two tasks one after the other with the keyboard, into the first column (V28): the
  // quiet button "Aufgabe" at the end of the column turns into a field. Enter adds the task
  // and the field stays for the next one. The mouse is not moved.
  // On a phone the line stands at the bottom of the screen instead, above the bottom bar,
  // and names the column in sight (V37).
  const add = board.getByRole("button", { name: "Aufgabe in Offen anlegen" });
  const input = page.getByRole("textbox", { name: "Neue Aufgabe in Offen" });
  if (phone) {
    await expect(add).toHaveCount(0);
    await expect(input).toHaveAttribute("placeholder", "Aufgabe in „Offen“");
    await input.focus();
  } else {
    await expect(add).toHaveText("Aufgabe");
    await expect(input).toHaveCount(0);
    await add.focus();
    await page.keyboard.press("Enter");
  }
  await expect(input).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.keyboard.type("Firewall-Regelwerk prüfen");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "Firewall-Regelwerk prüfen" })).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await page.keyboard.type("Zertifikat verlängern");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "Zertifikat verlängern" })).toBeVisible();
  await expect(
    board.getByRole("region", { name: "Offen", exact: true }).getByRole("article"),
  ).toHaveText([/Firewall-Regelwerk prüfen/, /Zertifikat verlängern/]);
  if (!phone) {
    // Escape closes the field; the button is back and has the focus.
    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(add).toBeFocused();
  }

  // Check one off: struck through, in the done column, and it stays after a reload.
  await page.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" }).click();
  await expect(
    board
      .getByRole("region", { name: "Erledigt", exact: true })
      .getByRole("link", { name: "Zertifikat verlängern" }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" }),
  ).toBeChecked();
  await page.reload();
  await expect(
    page.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" }),
  ).toBeChecked();
  await expect(page.getByRole("link", { name: "Zertifikat verlängern" })).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Open the task view.
  await page.getByRole("link", { name: "Firewall-Regelwerk prüfen" }).click();
  await expect(taskPanel(page, "Firewall-Regelwerk prüfen")).toBeVisible();
  await expect(page).toHaveTitle("Firewall-Regelwerk prüfen – Hakerl");
  // The description stands as set text (V33); empty, it says what a click does. There is no
  // button "Bearbeiten" and none to save (V11).
  const description = page.getByRole("textbox", { name: "Beschreibung" });
  await expect(description).toHaveText("Beschreibung hinzufügen");
  await expect(
    page.getByRole("button", { name: /^(Beschreibung bearbeiten|Bearbeiten)$/ }),
  ).toHaveCount(0);

  // Description with Markdown: a click makes the text the field, leaving the field saves.
  // Shown formatted, markup in the text stays text.
  await description.click();
  await expect(description).toBeFocused();
  await description.fill(
    "**Vor Ort** erledigen\n\n- Regeln exportieren\n- <img src=x onerror=alert(1)> prüfen",
  );
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.keyboard.press("Tab");
  await expect(page.locator("strong", { hasText: "Vor Ort" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Speichern", exact: true })).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: "Regeln exportieren" })).toBeVisible();
  await expect(page.getByRole("main").locator("img")).toHaveCount(0);

  // Rename: the title is edited in place and saves by itself (U1), here with Enter.
  await expect(page.getByRole("button", { name: "Titel speichern" })).toHaveCount(0);
  const title = page.getByRole("textbox", { name: "Titel", exact: true });
  await title.fill("Firewall prüfen");
  await title.press("Enter");
  await expect(taskPanel(page).getByText("Gespeichert")).toBeVisible();
  await expect(taskPanel(page, "Firewall prüfen")).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Trash: needs a confirmation, then the task is gone from the project.
  await trashTask(page);
  await expect(page.getByRole("heading", { level: 1, name: project.name })).toBeVisible();
  await expect(page.getByRole("link", { name: "Zertifikat verlängern" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Firewall prüfen" })).toHaveCount(0);
});

test("due dates say Heute and Überfällig in words and can be set with a time (A2)", async ({
  page,
  account,
  setTheme,
}, testInfo) => {
  // The colours below are those of the standard template.
  await setTheme({ template: "stahlblau", mode: "light" });
  // The account uses the default time zone Europe/Vienna.
  const dayInVienna = (offsetDays: number) => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(
      new Date(),
    );
    const date = new Date(`${today}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + offsetDays);
    return date.toISOString().slice(0, 10);
  };
  const created = await account.api.post("/api/projects", {
    data: { name: `Termine ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  for (const [title, offset] of [
    ["Längst fällig", -1],
    ["Heute fällig", 0],
    ["Später fällig", 400],
  ] as const) {
    const response = await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title, due: { date: dayInVienna(offset) } },
    });
    expect(response.status()).toBe(201);
  }

  await page.goto(`/projects/${project.id}`);
  const colours = expectedColours("stahlblau", "light");
  const row = (title: string) => page.getByRole("listitem").filter({ hasText: title });

  // Overdue: danger colour and the word; today: tinted and the word; later: quiet date.
  const overdue = row("Längst fällig").locator("[data-due]");
  await expect(overdue).toHaveAttribute("data-due", "overdue");
  await expect(overdue).toHaveText(/^Überfällig seit /);
  await expect(overdue).toHaveCSS("color", colours.danger);
  const today = row("Heute fällig").locator("[data-due]");
  await expect(today).toHaveText("Heute");
  await expect(today).toHaveCSS("color", colours.softText);
  await expect(row("Später fällig").locator("[data-due]")).toHaveAttribute("data-due", "upcoming");
  await expectNoAccessibilityViolations(page);

  // Set today with a time in the task view, then remove the due date.
  await page.getByRole("link", { name: "Später fällig" }).click();
  await expect(taskPanel(page, "Später fällig")).toBeVisible();
  // The fields save by themselves (U1); there is no button for it.
  await setDue(page, dayInVienna(0), "23:59");
  await expect(page.getByRole("button", { name: "Fälligkeit speichern" })).toHaveCount(0);
  // The card behind the panel says the same; the check goes by the row in the panel.
  const dueRow = detailRow(page, "Fälligkeit");
  await expect(dueRow).toContainText("Heute, 23:59");
  await page.reload();
  await expect(dueRow).toContainText("Heute, 23:59");
  const due = dueField(page);
  await expect(due).toContainText("Heute, 23:59");
  await expect(due).toHaveAttribute("data-time", "23:59");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  await clearDate(due);
  // Empty again: the row stays and says so (V69).
  await expect(dueRow).toContainText("Fälligkeit: Keine");
  await expect(due).toHaveAttribute("data-value", "");
});

test("priority, star and assignment: only people with access can be assigned (A6, A7)", async ({
  page,
  account,
  playwright,
  baseURL,
}, testInfo) => {
  // Erika's private project, shared with Max only.
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const created = await account.api.post("/api/projects", {
    data: { name: `Zuweisung ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: maxId, role: "READ" }] },
  });
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Switch-Tausch" },
    })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  await choose(page.getByRole("combobox", { name: "Priorität" }), "Hoch");
  await page.getByRole("button", { name: "Als wichtig markieren: Switch-Tausch" }).click();
  await expect(
    page.getByRole("button", { name: "Wichtig, Markierung entfernen: Switch-Tausch" }),
  ).toHaveAttribute("aria-pressed", "true");

  // Only the owner and Max are offered: nobody else has access to this project.
  await openDetail(page, "Zuständig");
  const people = page.getByRole("group", { name: "Zuständige Personen" });
  await expect(people.getByRole("checkbox")).toHaveCount(2);
  await people.getByText(MEMBER.name, { exact: true }).click();
  await expect(people.getByRole("checkbox", { name: MEMBER.name })).toBeChecked();
  await expect(detailRow(page, "Zuständig")).toContainText(MEMBER.name);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await closeDetail(page, "Zuständig");
  await expect(detailRow(page, "Zuständig")).toBeFocused();

  // The card on the board shows all three at a glance.
  await projectLink(page).click();
  const card = page.getByRole("article", { name: "Switch-Tausch" });
  await expect(card.getByText("Priorität: Hoch")).toBeVisible();
  await expect(card.getByTitle(MEMBER.name)).toBeVisible();
  await expect(card.getByText("Wichtig", { exact: true })).toBeAttached();
  // In the list the star is a button of its row; on a phone it stands in the menu of the row
  // (V54), and the set star is still shown.
  await chooseView(page, "Liste");
  const row = page.getByRole("listitem").filter({ hasText: "Switch-Tausch" });
  if (testInfo.project.name === "phone") {
    await expect(row.getByText("Wichtig", { exact: true })).toBeAttached();
    await row.getByRole("button", { name: "Menü der Aufgabe: Switch-Tausch" }).click();
    await expect(
      page.getByRole("menu").getByRole("menuitem", { name: "Wichtig, Markierung entfernen" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  } else {
    await expect(
      row.getByRole("button", { name: "Wichtig, Markierung entfernen: Switch-Tausch" }),
    ).toBeVisible();
  }
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Max sees his assignment; the API refuses a person without access.
  const max = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  const seen = (await (await max.get(`/api/tasks/${task.id}`)).json()) as {
    priority: string;
    starred: boolean;
    assignees: { name: string }[];
  };
  expect(seen).toMatchObject({
    priority: "HIGH",
    starred: true,
    assignees: [{ name: MEMBER.name }],
  });
  await max.dispose();
  const outsider = directory.find((person) => person.name === "Tom Berger")?.id ?? "";
  const refused = await account.api.patch(`/api/tasks/${task.id}`, {
    data: { assigneeIds: [outsider] },
  });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "ASSIGNEE_WITHOUT_ACCESS" });
});

// A8 and A9 in the interface: checklist with progress, labels in the token colours.

test("a task gets a checklist with progress and coloured labels", async ({
  page,
  account,
  setTheme,
}, testInfo) => {
  await setTheme({ template: "stahlblau", mode: "light" });
  const created = await account.api.post("/api/projects", {
    data: { name: `Checkliste ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Router tauschen" },
    })
  ).json()) as { id: string };
  // Labels are shared by everybody, so every run uses its own name.
  const labelName = `Vor Ort ${testInfo.project.name} ${String(Date.now()).slice(-6)}`;

  await page.goto(`/tasks/${task.id}`);
  const checklist = page.getByRole("region", { name: "Unteraufgaben" });
  // An empty checklist is just the line for a new item (V33): no sentence about nothing,
  // and no button of its own to add one.
  const add = checklist.getByRole("textbox", { name: "Neue Unteraufgabe" });
  await expect(add).toHaveAttribute("placeholder", "Unteraufgabe anlegen");
  await expect(checklist.getByText("Noch keine Unteraufgaben.")).toHaveCount(0);
  await expect(checklist.getByRole("button", { name: "Unteraufgabe anlegen" })).toHaveCount(0);

  // Three items with the keyboard, one checked off, one renamed, one deleted. Enter adds an
  // item, and the line keeps the focus for the next one.
  await add.focus();
  for (const title of ["Ersatzgerät bestellen", "Konfiguration sichern", "Kunden informieren"]) {
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    await expect(add).toBeFocused();
    await expect(add).toHaveValue("");
    await expect(checklist.getByRole("checkbox", { name: `Erledigt: ${title}` })).toBeVisible();
  }
  await checklist.getByRole("checkbox", { name: "Erledigt: Ersatzgerät bestellen" }).click();
  await expect(checklist.getByText("1 von 3 erledigt")).toBeAttached();
  const title = checklist.getByRole("textbox", {
    name: "Titel der Unteraufgabe: Konfiguration sichern",
  });
  await title.fill("Konfiguration exportieren");
  await title.press("Enter");
  await expect(
    checklist.getByRole("checkbox", { name: "Erledigt: Konfiguration exportieren" }),
  ).toBeVisible();
  await checklist.getByRole("button", { name: "Löschen: Kunden informieren" }).click();
  await expect(checklist.getByText("1 von 2 erledigt")).toBeAttached();

  // A new label in violet, added to the task at once.
  const labels = await openDetail(page, "Labels");
  // The form for a new label opens on demand (U12) and takes the focus.
  await expect(labels.getByRole("textbox", { name: "Name des neuen Labels" })).toHaveCount(0);
  await labels.getByRole("button", { name: "Neues Label" }).click();
  await expect(labels.getByRole("textbox", { name: "Name des neuen Labels" })).toBeFocused();
  await labels.getByRole("textbox", { name: "Name des neuen Labels" }).fill(labelName);
  await choose(labels.getByRole("combobox", { name: "Farbe" }), "Violett");
  await labels.getByRole("button", { name: "Label anlegen" }).click();
  await expect(labels.getByRole("checkbox", { name: labelName })).toBeChecked();
  // Created: the form is closed again and the focus is back on the button.
  await expect(labels.getByRole("button", { name: "Neues Label" })).toBeFocused();
  // A chip is neutral and carries a dot in the colour of its label, next to its name (V29).
  const chip = labels.locator("[data-label-chip]").filter({ hasText: labelName });
  await expect(chip).toHaveCSS("background-color", expectedColours("stahlblau", "light").well);
  await expect(chip).toHaveCSS("color", expectedColours("stahlblau", "light").text);
  await expect(chip.locator("[data-label-dot]")).toHaveCSS(
    "background-color",
    expectedLabelColours("violett", "light").fg,
  );
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Everything is stored: after a reload the list row shows label and progress.
  await page.goto(`/projects/${project.id}`);
  const row = page.getByRole("listitem").filter({ hasText: "Router tauschen" });
  await expect(row.getByText(labelName, { exact: true })).toBeVisible();
  await expect(row.getByText("1/2", { exact: true })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The dark side of the tokens keeps the chips readable.
  await setTheme({ template: "stahlblau", mode: "dark" });
  await page.reload();
  const rowChip = row.locator("[data-label-chip]").filter({ hasText: labelName });
  await expect(rowChip).toHaveCSS("background-color", expectedColours("stahlblau", "dark").well);
  await expect(rowChip.locator("[data-label-dot]")).toHaveCSS(
    "background-color",
    expectedLabelColours("violett", "dark").fg,
  );
  await expectNoAccessibilityViolations(page);

  // A member may not rename or delete labels.
  const all = (await (await account.api.get("/api/labels")).json()) as {
    id: string;
    name: string;
  }[];
  const own = all.find((label) => label.name === labelName);
  expect(own).toBeDefined();
  expect(
    (await account.api.patch(`/api/labels/${own?.id ?? ""}`, { data: { name: "x" } })).status(),
  ).toBe(403);
  expect((await account.api.delete(`/api/labels/${own?.id ?? ""}`)).status()).toBe(403);
});

// Review of Phase 2: a row with every detail left no room for the title on narrow screens.

test("a task with every detail keeps a readable title and never scrolls sideways", async ({
  page,
  account,
}, testInfo) => {
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const created = await account.api.post("/api/projects", {
    data: { name: `Volle Zeile ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: maxId, role: "EDIT" }] },
  });
  const title = "Router im Serverraum tauschen und Konfiguration zurückspielen";
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: {
        title,
        due: { date: "2020-01-15", time: "14:00" },
        priority: "HIGH",
        starred: true,
        assigneeIds: [maxId],
      },
    })
  ).json()) as { id: string };
  await account.api.post(`/api/tasks/${task.id}/subtasks`, { data: { title: "Gerät bestellen" } });
  await account.api.post(`/api/tasks/${task.id}/comments`, { data: { body: "Ist bestellt." } });
  await account.api.post(`/api/tasks/${task.id}/links`, {
    data: { url: "http://intranet/wiki/router" },
  });

  await page.goto(`/projects/${project.id}`);
  const row = page.getByRole("listitem").filter({ hasText: title });
  const link = row.getByRole("link", { name: title });
  await expect(link).toBeVisible();
  // Every detail is there ...
  await expect(row.getByText("0 von 1 erledigt")).toBeAttached();
  await expect(row.getByText("1 Anhang")).toBeAttached();
  await expect(row.getByText("1 Kommentar")).toBeAttached();
  await expect(row.getByText("Priorität: Hoch")).toBeVisible();
  await expect(row.getByText(/Überfällig seit/)).toBeVisible();
  await expect(row.getByTitle(MEMBER.name)).toBeVisible();
  // ... the title has room, and the page does not scroll sideways.
  const box = await link.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(150);
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(0);
  if (testInfo.project.name === "phone") {
    // On a phone the details stand below the title (design guide "Handy"). The area to hit
    // of the title reaches 12 px below its text; the details begin below the text.
    const details = await row.getByText("Priorität: Hoch").boundingBox();
    expect(details?.y ?? 0).toBeGreaterThan((box?.y ?? 0) + (box?.height ?? 0) - 13);
  }
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
});

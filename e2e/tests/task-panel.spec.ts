import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  pageScroll,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { setDate } from "../support/date.js";
import {
  closeDetail,
  closeTask,
  detailRow,
  dueField,
  openDetail,
  projectLink,
  taskPanel,
  unfoldDetails,
} from "../support/task.js";

// U1 and U8 in the interface: a task opens as a panel over the page it was opened from, and
// closing it leaves that page as it was.

const dayInVienna = (offset: number) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

test("a task opens from the board as a panel; the board stays behind it (U1)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const phone = testInfo.project.name === "phone";
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Fenster ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const ids: string[] = [];
  for (const title of ["Angebot schreiben", "Termin abstimmen"]) {
    const created = await account.api.post(`/api/projects/${projectId}/tasks`, {
      data: { title },
    });
    ids.push(((await created.json()) as { id: string }).id);
  }

  await page.goto(`/projects/${projectId}`);
  // Behind the panel the board is out of reach for screen readers, but it is there to see.
  const card = page.locator("article", { hasText: "Angebot schreiben" });
  const link = page.getByRole("link", { name: "Angebot schreiben" });
  await expect(card).toBeVisible();
  const before = await card.boundingBox();

  // By mouse: a click on the card.
  await link.click();
  const panel = taskPanel(page, "Angebot schreiben");
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tasks/${ids[0] ?? ""}$`));
  await expect(page).toHaveTitle("Angebot schreiben – Hakerl");
  await expect(panel.getByRole("checkbox", { name: "Erledigt", exact: true })).toBeVisible();
  // The board has not moved; the header behind still names the project.
  await expect(card).toBeVisible();
  expect(await card.boundingBox()).toEqual(before);
  await expect(page.locator("header h1")).toHaveText(`Fenster ${tag}`);
  // At the right, 600 px wide (V32); on a phone it fills the screen.
  const box = await panel.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBe(width);
  if (phone) {
    expect(box?.width).toBe(width);
  } else {
    expect(box?.width).toBe(600);
    // The card starts left of the panel: the board is in sight beside it.
    expect(before?.x ?? 0).toBeLessThan(box?.x ?? 0);
  }
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Escape closes; the address is the project again and the focus is back on the card.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(link).toBeFocused();
  await expect(page).toHaveTitle(`Fenster ${tag} – Hakerl`);

  // By keyboard: Enter on the card opens, the button closes, the focus comes back.
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await closeTask(page);
  await expect(link).toBeFocused();

  // A click beside the panel closes it too (on a phone there is no room beside it).
  if (!phone) {
    await link.click();
    await expect(panel).toBeVisible();
    // The panel has settled once it holds the focus; only then it listens for clicks beside it.
    await expect(panel).toBeFocused();
    await page.mouse.click(40, 400);
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  }

  // The back button of the browser closes the panel as well; forward opens it again.
  await link.click();
  await expect(panel).toBeVisible();
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(card).toBeVisible();
  await page.goForward();
  await expect(panel).toBeVisible();
  await closeTask(page);

  // Called by its address the task is a page of its own, with the way to its project (U8).
  await page.goto(`/tasks/${ids[0] ?? ""}`);
  await expect(page.locator("header h1")).toHaveText("Angebot schreiben");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Aufgabe schließen" })).toHaveCount(0);
  await expect(projectLink(page)).toHaveText(`Zum Projekt Fenster ${tag}`);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await projectLink(page).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(card).toBeVisible();
});

test("closing a task leaves the view behind as it was: same filter, same place (U8)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Zurück ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  // Enough overdue tasks to scroll, and one for today that the filter hides.
  for (let n = 1; n <= 24; n += 1) {
    await account.api.post(`/api/projects/${projectId}/tasks`, {
      data: {
        title: `Offen ${String(n).padStart(2, "0")} ${tag}`,
        due: { date: dayInVienna(-2), time: null },
      },
    });
  }
  await account.api.post(`/api/projects/${projectId}/tasks`, {
    data: { title: `Heute ${tag}`, due: { date: dayInVienna(0), time: null } },
  });

  await page.goto("/planned");
  const main = page.locator("main");
  await page
    .getByRole("navigation", { name: "Auswahl" })
    .getByRole("link", { name: /^Überfällig/ })
    .click();
  await expect(page).toHaveURL(/\/planned\?zeige=overdue$/);
  const last = main.getByRole("link", { name: new RegExp(`Offen 24 ${tag}`) });
  // The filtered list has arrived once the task of today is gone.
  await expect(main.getByText(`Heute ${tag}`)).toHaveCount(0);
  await expect(last).toBeVisible();
  // Hovering brings the row into sight exactly as the click will; then the place is read.
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const scrolled = await pageScroll(page);
  expect(scrolled).toBeGreaterThan(0);

  await last.click();
  const panel = taskPanel(page, `Offen 24 ${tag}`);
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  // Behind the panel: still "Geplant", still only the overdue tasks, still at the same place.
  await expect(page.locator("header h1")).toHaveText("Geplant");
  await expect(main.getByText(`Offen 01 ${tag}`)).toBeAttached();
  await expect(main.getByText(`Heute ${tag}`)).toHaveCount(0);
  expect(await pageScroll(page)).toBe(scrolled);

  await closeTask(page);
  await expect(page).toHaveURL(/\/planned\?zeige=overdue$/);
  await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Auswahl" }).getByRole("link", { name: /^Überfällig/ }),
  ).toHaveAttribute("aria-current", "page");
  await expect(main.getByRole("link", { name: new RegExp(`Offen 01 ${tag}`) })).toBeAttached();
  await expect(main.getByText(`Heute ${tag}`)).toHaveCount(0);
  expect(await pageScroll(page)).toBe(scrolled);
  await expect(last).toBeFocused();

  // A change made in the panel shows in the view behind once the panel is closed.
  await last.click();
  await panel.getByRole("checkbox", { name: "Erledigt", exact: true }).click();
  await closeTask(page);
  await expect(main.getByText(`Offen 24 ${tag}`)).toHaveCount(0);
  await expect(page).toHaveURL(/\/planned\?zeige=overdue$/);

  // Reloading with the panel open keeps both: the task in the panel, the view behind it.
  const other = main.getByRole("link", { name: new RegExp(`Offen 23 ${tag}`) });
  await other.click();
  await expect(taskPanel(page, `Offen 23 ${tag}`)).toBeVisible();
  await page.reload();
  await expect(taskPanel(page, `Offen 23 ${tag}`)).toBeVisible();
  await expect(page.locator("header h1")).toHaveText("Geplant");
  await closeTask(page);
  await expect(page).toHaveURL(/\/planned\?zeige=overdue$/);
});

test("title and due date save by themselves and are still there after a reload (U1)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Speichern ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const { id: taskId } = (await (
    await account.api.post(`/api/projects/${projectId}/tasks`, {
      data: { title: "Angebot schreiben" },
    })
  ).json()) as { id: string };
  const stored = async () =>
    (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
      title: string;
      dueDate: string | null;
    };

  await page.goto(`/projects/${projectId}`);
  await page.getByRole("link", { name: "Angebot schreiben" }).click();
  const panel = taskPanel(page);
  const title = panel.getByRole("textbox", { name: "Titel", exact: true });
  await expect(title).toHaveValue("Angebot schreiben");
  // No buttons to save the title or the due date.
  await expect(page.getByRole("button", { name: "Titel speichern" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Fälligkeit speichern" })).toHaveCount(0);

  // The title saves when the focus leaves the field.
  await title.fill("Angebot an Huber schreiben");
  await page.keyboard.press("Tab");
  await expect(panel.getByText("Gespeichert")).toBeVisible();
  await expect.poll(async () => (await stored()).title).toBe("Angebot an Huber schreiben");

  // A day from the calendar is saved at once (V10): no field of the browser, no button.
  const due = await openDetail(page, "Fälligkeit");
  const date = dueField(page);
  await expect(due.locator("input")).toHaveCount(0);
  await setDate(date, "2031-03-14");
  await expect(date).toContainText("Fr., 14. März 2031");
  await expect(due.getByText("Gespeichert")).toBeVisible();
  await expect.poll(async () => (await stored()).dueDate).toBe("2031-03-14");
  await expect(detailRow(page, "Fälligkeit")).toContainText("14. März 2031");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // After a reload both are there.
  await page.reload();
  await expect(taskPanel(page, "Angebot an Huber schreiben")).toBeVisible();
  await expect(title).toHaveValue("Angebot an Huber schreiben");
  await expect(detailRow(page, "Fälligkeit")).toContainText("14. März 2031");
  await expect(dueField(page)).toHaveAttribute("data-value", "2031-03-14");

  // An empty title is not saved: the stored one is back, and the field says why.
  await title.fill("");
  await page.keyboard.press("Tab");
  await expect(title).toHaveValue("Angebot an Huber schreiben");
  await expect(panel.getByText("Ein leerer Titel wird nicht gespeichert.")).toBeVisible();
  expect((await stored()).title).toBe("Angebot an Huber schreiben");

  // Closing the panel while a field is still in use saves what stands in it.
  await title.fill("Angebot an Huber schicken");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Angebot an Huber schicken" })).toBeVisible();
  expect((await stored()).title).toBe("Angebot an Huber schicken");
});

test("at 1440 × 900 head, details and the start of the description are in sight; no form is open (U1, U12)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "a check of the desktop layout");
  const tag = `${testInfo.project.name}-${Date.now()}`;
  await page.setViewportSize({ width: 1440, height: 900 });
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Überblick ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const { id: taskId } = (await (
    await account.api.post(`/api/projects/${projectId}/tasks`, {
      data: {
        title: "Firewall-Regelwerk prüfen und mit dem Kunden die offenen Punkte abstimmen",
        due: { date: "2031-03-14", time: "16:00" },
        priority: "HIGH",
      },
    })
  ).json()) as { id: string };
  await account.api.patch(`/api/tasks/${taskId}`, {
    data: { description: "Erste Zeile der Beschreibung.\n\n- Regeln exportieren" },
  });

  /** Checks that everything the order names stands in the window, without scrolling. */
  const check = async (scope: ReturnType<typeof taskPanel>) => {
    // The details (V32, V69): three always as rows; what is empty behind one button.
    const details = ["Zuständig", "Fälligkeit", "Priorität"].map((name) => detailRow(page, name));
    const inSight = [
      // The top line: the place of the task, "Mein Tag", the star, the menu.
      detailRow(page, "Projekt"),
      scope.getByRole("button", { name: "Zu „Mein Tag“ hinzufügen" }),
      scope.getByRole("button", { name: /^Als wichtig markieren/ }),
      scope.getByRole("button", { name: "Menü der Aufgabe" }),
      scope.getByRole("checkbox", { name: "Erledigt", exact: true }),
      scope.getByRole("textbox", { name: "Titel", exact: true }),
      ...details,
      scope.getByRole("heading", { name: "Beschreibung" }),
      scope.getByText("Erste Zeile der Beschreibung."),
    ];
    for (const part of inSight) {
      await expect(part).toBeVisible();
      const box = await part.boundingBox();
      expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(900);
    }
    // The long title is shown in full, on two lines.
    const title = await scope.getByRole("textbox", { name: "Titel", exact: true }).boundingBox();
    expect(title?.height ?? 0).toBeGreaterThan(50);
    // Rows first, then behind "Mehr hinzufügen" (V69) the buttons of what is empty, which
    // share a line: the order on the page is the order of the keyboard.
    await expect(scope.locator('[data-detail-set="false"]')).toHaveCount(0);
    await unfoldDetails(page);
    const places = await scope.locator("[data-detail]").evaluateAll((nodes) =>
      nodes.map((node) => ({
        set: node.getAttribute("data-detail-set") === "true",
        top: Math.round(node.getBoundingClientRect().top),
      })),
    );
    // People, further projects, start, due date, hard deadline, labels, priority, progress,
    // time, repetition, reminders, customer.
    expect(places.length).toBe(12);
    expect(places.map((place) => place.set)).toEqual(
      [...places.map((place) => place.set)].sort((a, b) => Number(b) - Number(a)),
    );
    expect(places.map((place) => place.top)).toEqual(
      [...places.map((place) => place.top)].sort((a, b) => a - b),
    );
    // Nothing is open: no fields of a due date, a new label, a reminder, a link, a move (U12).
    await expect(scope.getByLabel("Datum", { exact: true })).toHaveCount(0);
    await expect(scope.getByRole("textbox", { name: "Name des neuen Labels" })).toHaveCount(0);
    await expect(scope.getByLabel("Zeitpunkt der Erinnerung")).toHaveCount(0);
    await expect(scope.getByRole("textbox", { name: "Adresse des Links" })).toHaveCount(0);
    await expect(scope.getByRole("combobox", { name: "Projekt der Aufgabe" })).toHaveCount(0);
  };

  // In the panel.
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("link", { name: /^Firewall-Regelwerk prüfen/ }).click();
  const panel = taskPanel(page);
  await expect(panel).toBeVisible();
  await check(panel);
  expect(await panel.locator("[data-panel-scroll]").evaluate((element) => element.scrollTop)).toBe(
    0,
  );
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // And as a page of its own. (Calling the same address again would count as a reload, which
  // keeps the panel; so the panel is closed first.)
  await closeTask(page);
  await page.goto(`/tasks/${taskId}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await check(page.getByRole("main"));
  expect(await pageScroll(page)).toBe(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
});

test("the panel never asks before it closes: the description saves itself, a comment waits as a draft (V6, V11)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const phone = testInfo.project.name === "phone";
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Nachfrage ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  // Shared with Max, so that a comment has somebody to mention.
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  await account.api.put(`/api/projects/${projectId}/shares`, {
    data: {
      users: [
        { userId: directory.find((person) => person.name === MEMBER.name)?.id ?? "", role: "EDIT" },
      ],
    },
  });
  const { id: taskId } = (await (
    await account.api.post(`/api/projects/${projectId}/tasks`, {
      data: { title: "Vertrag prüfen" },
    })
  ).json()) as { id: string };

  await page.goto(`/projects/${projectId}`);
  const link = page.getByRole("link", { name: "Vertrag prüfen" });
  await link.click();
  const panel = taskPanel(page, "Vertrag prüfen");
  // No question about text that is not saved comes up anywhere in this test (V6).
  const question = page.getByRole("alertdialog");

  // A description that is typed saves by itself (V11, V33): Escape closes the panel without
  // a question, and what was typed is stored.
  const field = panel.getByRole("textbox", { name: "Beschreibung" });
  await field.click();
  await field.fill("Entwurf, beim Schließen gespeichert");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect
    .poll(
      async () =>
        ((await (await account.api.get(`/api/tasks/${taskId}`)).json()) as { description: string })
          .description,
    )
    .toBe("Entwurf, beim Schließen gespeichert");
  // Still there after a reload (V11).
  await page.reload();
  await link.click();
  await expect(panel.getByText("Entwurf, beim Schließen gespeichert")).toBeVisible();

  // A comment that is written and not sent (V6): Escape closes at once, nobody asks, and
  // nothing is sent.
  const comment = panel.getByRole("textbox", { name: "Kommentar schreiben" });
  await comment.click();
  await page.keyboard.type("Entwurf");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect(link).toBeFocused();
  // Opened again, the draft stands in the field as it was left.
  await link.click();
  await expect(comment).toHaveValue("Entwurf");
  // The button closes without a question as well, and so does a click beside the panel.
  await panel.getByRole("button", { name: "Aufgabe schließen" }).click();
  await expect(panel).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await link.click();
  await expect(comment).toHaveValue("Entwurf");
  if (!phone) {
    // The panel has slid in before the click beside it counts.
    await atRest(page);
    await page.mouse.click(40, 400);
    await expect(panel).toHaveCount(0);
    await link.click();
    await expect(comment).toHaveValue("Entwurf");
  }

  // While the list of people is open, Escape closes the list and nothing else.
  await comment.click();
  await comment.fill("");
  await page.keyboard.type("Bitte ansehen @");
  const people = panel.getByRole("listbox", { name: "Personen zum Erwähnen" });
  await expect(people).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(people).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(comment).toBeFocused();
  // A person picked from the list belongs to the draft too.
  await page.keyboard.type("Max");
  await page.keyboard.press("Enter");
  await expect(comment).toHaveValue(`Bitte ansehen @${MEMBER.name} `);

  // The back button of the browser closes the task; the draft waits, also after a reload.
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await page.reload();
  await link.click();
  await expect(comment).toHaveValue(`Bitte ansehen @${MEMBER.name} `);
  // The draft survives when the window gets as narrow as a phone and wide again: the field
  // moves to the lower edge and back (review of step 3).
  if (!phone) {
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(comment).toHaveValue(`Bitte ansehen @${MEMBER.name} `);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(comment).toHaveValue(`Bitte ansehen @${MEMBER.name} `);
  }
  expect(await (await account.api.get(`/api/tasks/${taskId}/comments`)).json()).toEqual([]);

  // Sent, the comment carries its mention, and the draft is gone for good. In a wide window
  // Enter sends; on a phone the arrow in the field does.
  if (phone) await page.getByRole("button", { name: "Kommentar senden" }).click();
  else await comment.press("Enter");
  await expect(panel.getByRole("article").filter({ hasText: "Bitte ansehen" })).toBeVisible();
  await expect(comment).toHaveValue("");
  const stored = (await (await account.api.get(`/api/tasks/${taskId}/comments`)).json()) as {
    mentions: { name: string }[];
  }[];
  expect(stored.map((entry) => entry.mentions.map((mention) => mention.name))).toEqual([
    [MEMBER.name],
  ]);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await link.click();
  await expect(comment).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});

test("a task the user has no access to looks like one that does not exist (U1)", async ({
  page,
  playwright,
  baseURL,
}) => {
  // A private project of Max: Erika, who is signed in here, cannot see its task.
  const max = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  const { id: projectId } = (await (
    await max.post("/api/projects", {
      data: { name: `Privat von Max ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const { id: taskId } = (await (
    await max.post(`/api/projects/${projectId}/tasks`, { data: { title: "Nur für Max" } })
  ).json()) as { id: string };
  await max.dispose();

  const missing = page.getByText(
    "Diese Aufgabe gibt es nicht, oder du hast keinen Zugriff darauf.",
  );
  // No access reads exactly like an address that never existed.
  for (const id of [taskId, "018f0000-0000-7000-8000-000000000000"]) {
    await page.goto(`/tasks/${id}`);
    await expect(missing).toBeVisible();
    await expect(page.getByText("Nur für Max")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Titel", exact: true })).toHaveCount(0);
  }
  await expectNoAccessibilityViolations(page);
});

test("in the panel the focus stays with a control while it saves, and with its row when the control goes (review of phase 5b)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const labelName = `Fokus ${tag}`.slice(0, 40);
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Fokus ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  expect(
    (await account.api.post("/api/labels", { data: { name: labelName, color: "blau" } })).status(),
  ).toBe(201);
  await account.api.post(`/api/projects/${projectId}/tasks`, {
    data: { title: "Rechner einrichten", due: { date: "2031-03-14", time: null } },
  });

  await page.goto(`/projects/${projectId}`);
  await page.getByRole("link", { name: "Rechner einrichten" }).click();
  const panel = taskPanel(page, "Rechner einrichten");
  await expect(panel).toBeVisible();

  // The star: pressed with the keyboard, it keeps the focus.
  const star = panel.getByRole("button", { name: /^Als wichtig markieren/ });
  await star.focus();
  await page.keyboard.press("Space");
  const starred = panel.getByRole("button", { name: /^Wichtig, Markierung entfernen/ });
  await expect(starred).toHaveAttribute("aria-pressed", "true");
  await expect(starred).toBeFocused();

  // A label: ticked with the keyboard, the box keeps the focus, also after the answer.
  const labels = await openDetail(page, "Labels");
  const box = labels.getByRole("checkbox", { name: labelName });
  await box.focus();
  await page.keyboard.press("Space");
  await expect(box).toBeChecked();
  await expect(detailRow(page, "Labels")).toContainText(labelName);
  await expect(box).toBeFocused();
  await page.keyboard.press("Space");
  await expect(box).not.toBeChecked();
  await expect(detailRow(page, "Labels")).toContainText("Label hinzufügen");
  await expect(box).toBeFocused();

  await closeDetail(page, "Labels");
  await expect(detailRow(page, "Labels")).toBeFocused();

  // "Entfernen" in the calendar goes away with its work done: the focus is back on the date
  // field, not at the top of the view.
  const date = dueField(page);
  await date.focus();
  await page.keyboard.press("Enter");
  const remove = page.getByRole("button", { name: "Entfernen", exact: true });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(remove).toHaveCount(0);
  await expect(dueField(page)).toHaveAttribute("data-value", "");
  await expect(dueField(page)).toContainText("Fälligkeit: Keine");
  await expect(date).toBeFocused();

  // A time alone cannot be entered: without a day the calendar offers none.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(page.getByRole("button", { name: "Uhrzeit hinzufügen" })).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("grid")).toHaveCount(0);
});

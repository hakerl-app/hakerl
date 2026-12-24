import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";

// D6: the live connection, on the same origin as the app, as the browser opens it.

/** Opens /api/live in the page and returns the first message, or how it closed. */
function firstFromLive(): Promise<string> {
  return new Promise((resolve) => {
    const socket = new WebSocket(new URL("/api/live", location.href).href.replace(/^http/, "ws"));
    socket.onmessage = (event) => {
      resolve(String(event.data));
      socket.close();
    };
    socket.onclose = (event) => {
      resolve(`closed ${String(event.code)}`);
    };
  });
}

test("a signed-in page is greeted over the live connection, a signed-out one is turned away (D6)", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/my-day");
  expect(JSON.parse(await page.evaluate(firstFromLive))).toEqual({ type: "hello" });

  const signedOut = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  const other = await signedOut.newPage();
  await other.goto("/login");
  expect(await other.evaluate(firstFromLive)).toBe("closed 4401");
  await signedOut.close();
});

// D6, the acceptance of phase 9: what Erika does on a board shows in Max's window at once,
// without reloading it. Max's page carries a mark; a reload would wipe it.
test("a change on the board shows in a second window without reloading (D6)", async ({
  page,
  account,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "two windows side by side: once is enough");
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const api = account.api;

  // Erika's project, shared with Max.
  const directory = (await (await api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const { id: projectId } = (await (
    await api.post("/api/projects", { data: { name: `Live ${tag}`, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const { columns } = (await (await api.get(`/api/projects/${projectId}/board`)).json()) as {
    columns: { id: string; name: string }[];
  };
  const column = (name: string) => columns.find((entry) => entry.name === name)?.id ?? "";
  expect(
    (
      await api.put(`/api/projects/${projectId}/shares`, {
        data: { users: [{ userId: maxId, role: "EDIT" }] },
      })
    ).status(),
  ).toBe(200);
  const first = (await (
    await api.post(`/api/projects/${projectId}/tasks`, {
      data: { title: `Erste ${tag}`, columnId: column("Offen") },
    })
  ).json()) as { id: string };

  // Window A: Erika. Window B: Max, in a browser of his own.
  await page.goto(`/projects/${projectId}`);
  const max = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  expect(
    (await max.request.post("/api/auth/login", { data: MEMBER, headers: CSRF })).status(),
  ).toBe(200);
  const other = await max.newPage();
  await other.goto(`/projects/${projectId}`);
  const boardB = other.getByRole("group", { name: "Board" });
  const regionB = (name: string) => boardB.getByRole("region", { name, exact: true });
  await expect(regionB("Offen").getByRole("article")).toHaveText([new RegExp(`Erste ${tag}`)]);
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  const notReloaded = () =>
    other.evaluate(() => (window as unknown as { noReload?: boolean }).noReload === true);
  const soon = { timeout: 5000 };

  // (1) Erika adds a card in her window; it shows in Max's.
  await page.getByRole("button", { name: "Aufgabe in Offen anlegen" }).click();
  const input = page.getByRole("textbox", { name: "Neue Aufgabe in Offen" });
  await input.fill(`Neu ${tag}`);
  await input.press("Enter");
  await expect(
    regionB("Offen")
      .getByRole("article")
      .filter({ hasText: `Neu ${tag}` }),
  ).toBeVisible(soon);
  expect(await notReloaded()).toBe(true);

  // (2) A card moves to another column.
  await api.patch(`/api/tasks/${first.id}`, { data: { columnId: column("In Arbeit") } });
  await expect(regionB("In Arbeit").getByRole("article")).toHaveText(
    [new RegExp(`Erste ${tag}`)],
    soon,
  );

  // (3) A comment: the number on the card goes up.
  expect(
    (
      await api.post(`/api/tasks/${first.id}/comments`, { data: { body: "Erledigt bis Freitag." } })
    ).status(),
  ).toBe(201);
  await expect(regionB("In Arbeit").getByRole("article")).toContainText("1 Kommentar", soon);

  // (4) Max is offline while the title changes; back online, his window shows the new title.
  await max.setOffline(true);
  await api.patch(`/api/tasks/${first.id}`, { data: { title: `Umbenannt ${tag}` } });
  await max.setOffline(false);
  await other.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(regionB("In Arbeit").getByRole("article")).toHaveText(
    [new RegExp(`Umbenannt ${tag}`)],
    { timeout: 15_000 },
  );

  // (5) Erika names Max in a comment: his bell counts up at once, not after a minute.
  const bell = other.getByRole("banner").getByRole("button", { name: /^Benachrichtigungen/ });
  const shown = async () =>
    Number(/(\d+) ungelesen/.exec((await bell.getAttribute("aria-label")) ?? "")?.[1] ?? 0);
  const before = await shown();
  expect(
    (
      await api.post(`/api/tasks/${first.id}/comments`, {
        data: { body: "@Max Steiner bitte übernehmen.", mentionIds: [maxId] },
      })
    ).status(),
  ).toBe(201);
  await expect.poll(shown, soon).toBeGreaterThan(before);
  expect(await notReloaded()).toBe(true);

  // (6) Table and calendar (C6, C7) are the same data: a change shows there too.
  await other.goto(`/projects/${projectId}?ansicht=tabelle`);
  const row = other.getByRole("row", { name: new RegExp(`Umbenannt ${tag}`) });
  await expect(row).toBeVisible();
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  await api.patch(`/api/tasks/${first.id}`, { data: { priority: "HIGH" } });
  await expect(row).toContainText("Hoch", soon);
  expect(await notReloaded()).toBe(true);
  await other.goto(`/projects/${projectId}?ansicht=kalender&monat=2030-01`);
  const day = other
    .getByRole("grid", { name: "Januar 2030" })
    .getByRole("button", { name: /^Dienstag, 15\. Januar 2030/ });
  await expect(day).toHaveAccessibleName(/0 Aufgaben$/);
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  await api.patch(`/api/tasks/${first.id}`, { data: { due: { date: "2030-01-15", time: null } } });
  await expect(day).toHaveAccessibleName(/1 Aufgabe$/, soon);
  expect(await notReloaded()).toBe(true);

  // (7) A dependency (A14) shows in the open task of the other window.
  await other.goto(`/tasks/${first.id}`);
  await expect(other.getByRole("heading", { name: "Abhängigkeiten" })).toBeVisible();
  await expect(other.getByRole("list", { name: "Abhängigkeiten" })).toHaveCount(0);
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  const second = (await (
    await api.post(`/api/projects/${projectId}/tasks`, {
      data: {
        title: `Zweite ${tag}`,
        start: "2030-01-18",
        due: { date: "2030-01-20", time: null },
      },
    })
  ).json()) as { id: string };
  expect(
    (
      await api.post(`/api/tasks/${second.id}/relations`, {
        data: { kind: "WAITS_FOR", taskId: first.id },
      })
    ).status(),
  ).toBe(201);
  await expect(
    other.getByRole("list", { name: "Abhängigkeiten" }).getByRole("listitem"),
  ).toHaveText([new RegExp(`Blockiert\\s*Zweite ${tag}`)], soon);
  expect(await notReloaded()).toBe(true);

  // (8) The timeline (C12): a line between the two, and new days of a bar, as by a drag.
  await other.goto(`/projects/${projectId}?ansicht=kalender&zeitleiste=2030-01`);
  const timeline = other.getByRole("region", { name: "Januar 2030" });
  await expect(timeline.locator(`[data-line="${first.id} ${second.id}"]`)).toHaveCount(1);
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  await api.patch(`/api/tasks/${second.id}`, {
    data: { start: "2030-01-21", due: { date: "2030-01-24", time: null } },
  });
  await expect(
    timeline.getByRole("link", { name: new RegExp(`^Zweite ${tag}, 21\\.–24\\. Jan\\.`) }),
  ).toBeVisible(soon);
  expect(await notReloaded()).toBe(true);
  await max.close();
});

// Phase 12: what is saved for a person (B7, G6) shows in their second window, and the history
// of a task (A12) in the window of somebody else who has it open, all without reloading.
test("saved filters and favourites in a second window, the history in another person's (B7, G6, A12)", async ({
  page,
  account,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "two windows side by side: once is enough");
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const api = account.api;
  const soon = { timeout: 5000 };
  const mark = (window_: typeof page) =>
    window_.evaluate(() => {
      (window as unknown as { noReload?: boolean }).noReload = true;
    });
  const notReloaded = (window_: typeof page) =>
    window_.evaluate(() => (window as unknown as { noReload?: boolean }).noReload === true);

  const { id: projectId } = (await (
    await api.post("/api/projects", { data: { name: `Favorit ${tag}`, visibility: "PRIVATE" } })
  ).json()) as { id: string };

  // Window A and window B: the same person in two browsers.
  const second = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: account.storageState,
  });
  const other = await second.newPage();
  await other.goto("/my-day");
  const nav = other.getByRole("navigation", { name: "Hauptmenü" });
  await expect(nav.getByRole("link", { name: "Mein Tag" })).toBeVisible();
  await mark(other);

  // (1) A filter saved and pinned in window A shows under "Favoriten" in window B.
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("banner").getByRole("button", { name: "Filter", exact: true }).click();
  const filter = page.getByRole("dialog", { name: "Aufgaben filtern" });
  await choose(filter.getByRole("combobox", { name: "Priorität" }), "Hoch");
  await filter.getByRole("button", { name: "Filter speichern" }).click();
  const save = page.getByRole("dialog", { name: "Filter speichern" });
  await save.getByRole("checkbox", { name: "In der Seitenleiste anheften" }).check();
  await save.getByRole("textbox", { name: "Name" }).fill(`Dringend ${tag}`);
  await save.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect(save).toHaveCount(0);
  const favorites = nav.getByRole("region", { name: "Favoriten" });
  await expect(favorites.getByRole("link", { name: `Dringend ${tag}` })).toBeVisible(soon);

  // (2) The project pinned from its menu in window A follows.
  if (await filter.isVisible()) await page.keyboard.press("Escape");
  await page.getByRole("banner").getByRole("button", { name: "Menü des Projekts" }).click();
  await page.getByRole("menuitem", { name: "Als Favorit anheften" }).click();
  await expect(favorites.getByRole("link", { name: `Favorit ${tag}`, exact: true })).toBeVisible(
    soon,
  );
  expect(await notReloaded(other)).toBe(true);
  await second.close();

  // (3) Max has a task of the project open with its history; a change by its owner shows
  // there as a new first entry.
  const directory = (await (await api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  expect(
    (
      await api.put(`/api/projects/${projectId}/shares`, {
        data: { users: [{ userId: maxId, role: "EDIT" }] },
      })
    ).status(),
  ).toBe(200);
  const task = (await (
    await api.post(`/api/projects/${projectId}/tasks`, { data: { title: `Verlauf ${tag}` } })
  ).json()) as { id: string };
  const max = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  expect(
    (await max.request.post("/api/auth/login", { data: MEMBER, headers: CSRF })).status(),
  ).toBe(200);
  const maxPage = await max.newPage();
  await maxPage.goto(`/tasks/${task.id}`);
  await maxPage.getByRole("button", { name: "Verlauf anzeigen" }).click();
  const history = maxPage.getByRole("list", { name: "Verlauf" });
  await expect(history.getByRole("listitem")).toHaveText([/hat die Aufgabe angelegt\./]);
  await mark(maxPage);
  expect((await api.patch(`/api/tasks/${task.id}`, { data: { priority: "HIGH" } })).status()).toBe(
    200,
  );
  await expect(history.getByRole("listitem").first()).toHaveText(
    /hat die Priorität auf Hoch gesetzt\./,
    soon,
  );
  expect(await notReloaded(maxPage)).toBe(true);
  await max.close();
});

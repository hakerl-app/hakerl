import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  pageScroll,
  tooSmallTargets,
} from "../support/checks.js";
import { type Account, ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { layoutProblems } from "../support/layout.js";
import { openDetail, taskPanel } from "../support/task.js";

// H1: the app on the phone. A bar at the lower edge leads to the four places used most, and
// every page fits a window of 390 px: nothing reaches beyond the edge, every target is at
// least 44 px high, and the bar covers nothing.

const bar = (page: Page) => page.getByRole("navigation", { name: "Schnellzugriff" });

/**
 * A list with 24 tasks: longer than any window of the tests.
 * @param extra more for every task, e.g. a due date, so that the rows also stand in a view
 */
async function longList(account: Account, project: string, extra: object = {}) {
  const tag = `${project}-${Date.now()}`;
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Lang ${tag}`, visibility: "PRIVATE", kind: "LIST" },
    })
  ).json()) as { id: string };
  for (let n = 1; n <= 24; n += 1) {
    await account.api.post(`/api/projects/${id}/tasks`, {
      data: { title: `Zeile ${String(n).padStart(2, "0")} ${tag}`, ...extra },
    });
  }
  return { id, tag };
}

test("a page one goes to starts at its top; going back returns to the place one left (H1)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { id, tag } = await longList(account, testInfo.project.name);
  await page.goto(`/projects/${id}`);
  const last = page.getByRole("main").getByRole("link", { name: new RegExp(`Zeile 24 ${tag}`) });
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const place = await pageScroll(page);
  expect(place).toBeGreaterThan(200);

  // On to another page: it shows from its top, not from the middle.
  const menu = page.getByRole("navigation", { name: phone ? "Schnellzugriff" : "Hauptmenü" });
  await menu.getByRole("link", { name: phone ? /^Aufgaben/ : /^Meine Aufgaben/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  expect(await pageScroll(page)).toBe(0);

  // Back: the list is where it was left.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: `Lang ${tag}` })).toBeVisible();
  await expect(last).toBeInViewport();
  await expect.poll(() => pageScroll(page)).toBe(place);

  // Opening and closing a task over the page leaves the place alone.
  await last.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await pageScroll(page)).toBe(place);

  // Closing the task was a step of its own in the history. The page keeps its place under
  // that step too: on to another page and back, and the list is where it was.
  await menu.getByRole("link", { name: phone ? /^Aufgaben/ : /^Meine Aufgaben/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  expect(await pageScroll(page)).toBe(0);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: `Lang ${tag}` })).toBeVisible();
  await expect.poll(() => pageScroll(page)).toBe(place);
});

test("a page left from inside a task is found again at its place (H1)", async ({
  page,
  account,
}, testInfo) => {
  // The rows are due on a far day, so that they stand together at the end of "Geplant".
  const { id, tag } = await longList(account, testInfo.project.name, {
    due: { date: "2099-12-31", time: null },
  });
  await page.goto("/planned");
  const last = page.getByRole("main").getByRole("link", { name: new RegExp(`Zeile 24 ${tag}`) });
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const place = await pageScroll(page);
  expect(place).toBeGreaterThan(200);

  // The task opens over "Geplant"; its link to the list leads away from that page.
  await last.click();
  await expect(taskPanel(page)).toBeVisible();
  const where = await openDetail(page, "Projekt");
  await where.getByRole("link", { name: /^Zur Liste / }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`));
  await expect(page.getByRole("heading", { level: 1, name: `Lang ${tag}` })).toBeVisible();
  expect(await pageScroll(page)).toBe(0);

  // Back: the task again, over "Geplant" at the place it was left.
  await page.goBack();
  await expect(taskPanel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
  await expect.poll(() => pageScroll(page)).toBe(place);
});

test("the place is kept when the window changes between narrow and wide (H1)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { id, tag } = await longList(account, testInfo.project.name);
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: `Lang ${tag}` })).toBeVisible();
  // A phone turned on its side, or a window made narrow: what scrolls changes.
  await page.setViewportSize(phone ? { width: 900, height: 600 } : { width: 600, height: 700 });
  const last = page.getByRole("main").getByRole("link", { name: new RegExp(`Zeile 24 ${tag}`) });
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const place = await pageScroll(page);
  expect(place).toBeGreaterThan(200);

  await page
    .getByRole("navigation", { name: phone ? "Hauptmenü" : "Schnellzugriff" })
    .getByRole("link", { name: phone ? /^Meine Aufgaben/ : /^Aufgaben/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  expect(await pageScroll(page)).toBe(0);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: `Lang ${tag}` })).toBeVisible();
  await expect.poll(() => pageScroll(page)).toBe(place);
});

test("the place is found again when the page has to be loaded anew (H1)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const { id, tag } = await longList(account, testInfo.project.name);
  await page.clock.install();
  await page.goto(`/projects/${id}`);
  const last = page.getByRole("main").getByRole("link", { name: new RegExp(`Zeile 24 ${tag}`) });
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const place = await pageScroll(page);
  expect(place).toBeGreaterThan(200);

  await page
    .getByRole("navigation", { name: phone ? "Schnellzugriff" : "Hauptmenü" })
    .getByRole("link", { name: phone ? /^Aufgaben/ : /^Meine Aufgaben/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  // A long while later the list is no longer kept in memory: going back loads it again,
  // and for a moment the page is short.
  await page.clock.fastForward("10:00");
  await page.goBack();
  await expect(last).toBeAttached();
  await expect.poll(() => pageScroll(page)).toBe(place);
  await expect(last).toBeInViewport();
});

test.describe("on a wide window", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 768, "desktop only");

  test("there is no bar at the lower edge: the sidebar holds the places (H1)", async ({ page }) => {
    await page.goto("/my-day");
    await expect(page.getByRole("navigation", { name: "Hauptmenü" })).toBeVisible();
    await expect(bar(page)).toBeHidden();
  });
});

test.describe("on the phone", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 768, "phones only");

  test("the bar at the lower edge leads to the four places and marks where one is (H1)", async ({
    page,
  }) => {
    await page.goto("/my-day");
    const nav = bar(page);
    await expect(nav.getByRole("link")).toHaveText(["Mein Tag", "Aufgaben", "Projekte", "Geplant"]);
    await expect(nav.getByRole("link", { name: "Mein Tag" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // It lies at the lower edge, across the window, and each place is a target of 64 px.
    const viewport = page.viewportSize() ?? { width: 0, height: 0 };
    const box = (await nav.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
    expect(box.x).toBe(0);
    expect(box.width).toBe(viewport.width);
    expect(Math.round(box.y + box.height)).toBe(viewport.height);
    for (const link of await nav.getByRole("link").all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(64);
    }
    await expectNoAccessibilityViolations(page);

    await nav.getByRole("link", { name: "Aufgaben" }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(nav.getByRole("link", { name: "Aufgaben" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Mein Tag" })).not.toHaveAttribute("aria-current");

    await nav.getByRole("link", { name: "Geplant" }).click();
    await expect(page).toHaveURL(/\/planned$/);
    await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();

    await nav.getByRole("link", { name: "Projekte" }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Projekte und Listen" }),
    ).toBeVisible();
    await expect(nav.getByRole("link", { name: "Projekte" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("the page of all projects and lists opens a project, and the bar keeps its mark (H1)", async ({
    page,
    account,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Übersicht ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    // Creating a folder answers with all folders of the user.
    const folders = (await (
      await account.api.post("/api/folders", { data: { name: `Mappe ${tag}` } })
    ).json()) as { id: string; name: string }[];
    const folder = folders.find((entry) => entry.name === `Mappe ${tag}`) ?? { id: "" };
    expect(
      (await account.api.put(`/api/projects/${id}/folder`, { data: { folderId: folder.id } })).ok(),
    ).toBe(true);

    await page.goto("/projects");
    const region = page.getByRole("region", { name: `Ordner Mappe ${tag}` });
    const row = region.getByRole("link", { name: new RegExp(`Übersicht ${tag}`) });
    await expect(row).toContainText("Projekt · Privat");
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

    await row.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${id}$`));
    await expect(page.getByRole("heading", { level: 1, name: `Übersicht ${tag}` })).toBeVisible();
    await expect(bar(page).getByRole("link", { name: "Projekte" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await account.api.delete(`/api/folders/${folder.id}`);
  });

  test("the bar stays at the edge while the page scrolls and covers nothing (H1)", async ({
    page,
    account,
  }, testInfo) => {
    const { id, tag } = await longList(account, testInfo.project.name);
    await page.goto(`/projects/${id}`);
    const nav = bar(page);
    const viewport = page.viewportSize() ?? { width: 0, height: 0 };
    const rows = page
      .getByRole("main")
      .getByRole("link", { name: new RegExp(`Zeile \\d+ ${tag}`) });
    await expect(rows).toHaveCount(24);
    const edge = async () => {
      const box = (await nav.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
      return { top: box.y, bottom: Math.round(box.y + box.height) };
    };
    const ends = async (index: number) => {
      const box = (await rows.nth(index).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
      return { top: box.y, bottom: box.y + box.height };
    };
    expect((await edge()).bottom).toBe(viewport.height);
    // The rows further down are not in sight yet; they wait below the bar's upper edge, not
    // behind the bar.
    expect((await ends(23)).top).toBeGreaterThan(viewport.height);

    // Scrolled to the very end: the bar is still at the edge, and the last row ends above it.
    await rows.nth(23).scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const area = document.querySelector("[data-page-scroll]");
      if (area) area.scrollTop = area.scrollHeight;
    });
    expect(await pageScroll(page)).toBeGreaterThan(200);
    expect((await edge()).bottom).toBe(viewport.height);
    expect((await ends(23)).bottom).toBeLessThanOrEqual((await edge()).top + 0.5);
    // The window itself does not scroll: only the part above the bar does.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
    ).toBe(0);

    // With the keyboard: what gets the focus comes into sight above the bar.
    await page.evaluate(() => {
      const area = document.querySelector("[data-page-scroll]");
      if (area) area.scrollTop = 0;
    });
    for (const index of [9, 16, 23]) {
      await rows.nth(index).focus();
      const row = await ends(index);
      expect(row.bottom).toBeLessThanOrEqual((await edge()).top + 0.5);
      expect(row.top).toBeGreaterThanOrEqual(0);
    }
    // Nothing is half covered by the bar, so every target passes at every place.
    await expectNoAccessibilityViolations(page);
  });

  test("the window itself never scrolls, whatever stands far down the page (H1)", async ({
    page,
    account,
    browserName,
  }, testInfo) => {
    // Texts for screen readers and hidden inputs are placed out of the flow. Far down a long
    // page they must scroll with the page area, not make the window longer than the screen.
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const me = (await (await account.api.get("/api/auth/me")).json()) as { id: string };
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Tief ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    for (let n = 1; n <= 20; n += 1) {
      await account.api.post(`/api/projects/${id}/tasks`, {
        data: {
          title: `Tief ${String(n).padStart(2, "0")} ${tag}`,
          priority: "HIGH",
          assigneeIds: [me.id],
        },
      });
    }
    const viewport = page.viewportSize() ?? { width: 0, height: 0 };
    const windowExtra = () =>
      page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    const barBottom = async () => {
      const box = (await bar(page).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
      return Math.round(box.y + box.height);
    };

    await page.goto(`/projects/${id}?ansicht=liste`);
    await expect(page.getByRole("main").getByText(`Tief 20 ${tag}`)).toBeAttached();
    expect(await pageScroll(page)).toBe(0);
    expect(await windowExtra()).toBe(0);
    // Scrolling on past the end of the list does not move the window.
    await page.evaluate(() => {
      const area = document.querySelector("[data-page-scroll]");
      if (area) area.scrollTop = area.scrollHeight;
    });
    await page.mouse.move(195, 400);
    // Playwright's WebKit has no wheel at the size of a phone.
    if (browserName !== "webkit") await page.mouse.wheel(0, 3000);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await barBottom()).toBe(viewport.height);

    // The hidden inputs of the colour templates, the last of them far down.
    await page.goto("/settings/appearance");
    const templates = page.getByRole("radio");
    await expect(templates.last()).toBeAttached();
    expect(await windowExtra()).toBe(0);
    await templates.last().focus();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await barBottom()).toBe(viewport.height);
  });

  test("every page fits the phone: nothing beyond the edge, targets of 44 px (H1)", async ({
    page,
    account,
  }, testInfo) => {
    test.slow();
    const tag = `${testInfo.project.name}-${Date.now()}`;
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: {
          name: `Kunden-Onboarding und Einführung der neuen Telefonanlage ${tag}`,
          visibility: "TEAM",
        },
      })
    ).json()) as { id: string };
    const titles = [
      `Angebot für die neue Telefonanlage mit dem Lieferanten abstimmen ${tag}`,
      `Kurz ${tag}`,
      `Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen ${tag}`,
    ];
    const tasks: string[] = [];
    for (const title of titles) {
      const task = (await (
        await account.api.post(`/api/projects/${id}/tasks`, {
          data: { title, dueDate: "2026-11-30", priority: "HIGH" },
        })
      ).json()) as { id: string };
      tasks.push(task.id);
    }
    const first = tasks[0] ?? "";
    await account.api.patch(`/api/tasks/${first}`, { data: { important: true } });

    const pages: readonly [path: string, heading: string | RegExp][] = [
      ["/my-day", "Mein Tag"],
      ["/inbox", "Meine Aufgaben"],
      ["/planned", "Geplant"],
      ["/important", "Wichtig"],
      ["/assigned", "Mir zugewiesen"],
      ["/projects", "Projekte und Listen"],
      ["/projects/new", "Neues Projekt"],
      ["/lists/new", "Neue Liste"],
      ["/folders", "Ordner"],
      ["/projects/archived", "Archivierte Projekte"],
      [`/projects/${id}`, /^Kunden-Onboarding/],
      [`/projects/${id}?ansicht=liste`, /^Kunden-Onboarding/],
      [`/projects/${id}/settings`, /Einstellungen|Kunden-Onboarding/],
      [`/projects/${id}/archive`, /Archiv/],
      [`/projects/${id}/trash`, /Papierkorb/],
      [`/tasks/${first}`, /./],
      [`/search?q=${encodeURIComponent("Telefonanlage")}`, "Suche"],
      ["/settings/appearance", "Einstellungen"],
      ["/settings/profile", "Einstellungen"],
      ["/settings/notifications", "Einstellungen"],
      ["/settings/security", "Einstellungen"],
      ["/settings/export", "Einstellungen"],
      ["/settings/work", "Einstellungen"],
      ["/settings/templates", "Einstellungen"],
      ["/settings/interfaces", "Einstellungen"],
      ["/matrix", "Matrix"],
      ["/filters", /Filter/],
      ["/reports/time", /./],
      ["/reports/customers", /./],
      ["/reports/workload", /./],
      ["/reports/week", /./],
      [`/projects/${id}/notes`, /Notizen|Kunden-Onboarding/],
      [`/projects/${id}/overview`, /./],
    ];
    const problems: string[] = [];
    for (const [path, heading] of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      // What is still loading is not judged.
      await expect(page.getByRole("main").getByText("Wird geladen …")).toHaveCount(0);
      await expect(bar(page)).toBeVisible();
      // The largest iPhone, the common one, and a small phone (V79).
      for (const width of [430, 390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await atRest(page);
        const where = `${path} at ${String(width)} px`;
        const beyond = await pageOverflow(page);
        if (beyond > 0) problems.push(`${where}: ${String(beyond)} px beyond the edge`);
        for (const small of await tooSmallTargets(page)) problems.push(`${where}: ${small}`);
        for (const problem of await layoutProblems(page)) problems.push(`${where}: ${problem}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

test.describe("the pages of an admin on the phone", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("fit, and nothing stands on top of anything else (V79)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "the narrow windows are for the phone");
    test.slow();
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const problems: string[] = [];
    for (const path of [
      "users",
      "sign-in",
      "teams",
      "customers",
      "labels",
      "ai",
      "system",
      "projects",
      "audit",
    ]) {
      await page.goto(`/settings/${path}`);
      await expect(page.getByRole("heading", { level: 1, name: "Einstellungen" })).toBeVisible();
      await expect(page.getByRole("main").getByText("Wird geladen …")).toHaveCount(0);
      for (const width of [430, 390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await atRest(page);
        const where = `${path} at ${String(width)} px`;
        const beyond = await pageOverflow(page);
        if (beyond > 0) problems.push(`${where}: ${String(beyond)} px beyond the edge`);
        for (const small of await tooSmallTargets(page)) problems.push(`${where}: ${small}`);
        for (const problem of await layoutProblems(page)) problems.push(`${where}: ${problem}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

// Phase 8b on the phone: the board (V35) and the line for something new at the bottom (V37).

test("on a phone the board starts close to the top: one line of header, then the tabs of the columns (V35)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the tabs of the columns are for the phone");
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const { id } = (await (
    await account.api.post("/api/projects", {
      // Short enough for one line: a long name takes a second line (V65).
      data: { name: `Reiter ${Date.now() % 10000}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  for (const title of ["Erste Karte", "Zweite Karte"]) {
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title: `${title} ${tag}` } });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  const first = board.getByRole("article", { name: `Erste Karte ${tag}` });
  await expect(first).toBeVisible();

  // The first card begins at most 170 px below the upper edge: the title, one row with what is
  // used all the time (view, filter, AI; V68), and the tabs.
  const top = (await first.boundingBox())?.y ?? 999;
  expect(top).toBeLessThanOrEqual(170);
  await expect(page.getByRole("button", { name: "Ansicht: Board" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeInViewport();
  // No switch with four words and no line for a new column stand there; a new column is the
  // "+" at the end of the tabs of the columns.
  await expect(page.getByRole("main").getByRole("radiogroup", { name: "Ansicht" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Name der neuen Spalte" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Neue Spalte" })).toBeInViewport();

  // The columns are tabs with their number of cards; one column is in sight, as wide as the
  // screen.
  const tabs = page.getByRole("toolbar", { name: "Spalten" }).getByRole("button");
  await expect(tabs).toHaveText([/^Offen ?2/, /^In Arbeit ?0/, /^Erledigt/]);
  await expect(tabs.nth(0)).toHaveAttribute("aria-current", "true");
  const columns = board.getByRole("region");
  const shown = await columns.nth(0).boundingBox();
  expect(Math.round(shown?.width ?? 0)).toBe(390 - 32);
  await expect(columns.nth(0)).toBeInViewport({ ratio: 0.9 });
  await expect(columns.nth(1)).not.toBeInViewport({ ratio: 0.5 });

  // A tab brings its column into sight.
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute("aria-current", "true");
  await expect(columns.nth(1)).toBeInViewport({ ratio: 0.9 });
  await expect(columns.nth(0)).not.toBeInViewport({ ratio: 0.5 });
  // Swiping does the same, and the tab follows.
  await board.evaluate((node) => {
    node.scrollTo({ left: node.scrollWidth, behavior: "instant" });
  });
  await expect(tabs.nth(2)).toHaveAttribute("aria-current", "true");
  await expect(columns.nth(2)).toBeInViewport({ ratio: 0.9 });

  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
});

test("on a phone a new task is typed into the line at the bottom, on four pages (V37)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the line at the bottom is for the phone");
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const make = async (name: string, kind: "PROJECT" | "LIST") =>
    (
      (await (
        await account.api.post("/api/projects", {
          data: { name: `${name} ${tag}`, visibility: "PRIVATE", kind },
        })
      ).json()) as { id: string }
    ).id;
  const boardId = await make("Unten Board", "PROJECT");
  const listId = await make("Unten Liste", "LIST");

  /** Checks that the line stands above the bottom bar, and types a task into it. */
  const typeInto = async (name: string, title: string) => {
    const line = page.getByRole("textbox", { name, exact: true });
    await expect(line).toBeVisible();
    const lineBox = await line.boundingBox();
    const barBox = await bar(page).boundingBox();
    // Right above the bottom bar, in the lower part of the screen.
    expect((lineBox?.y ?? 0) + (lineBox?.height ?? 0)).toBeLessThanOrEqual((barBox?.y ?? 0) + 1);
    expect((barBox?.y ?? 0) - ((lineBox?.y ?? 0) + (lineBox?.height ?? 0))).toBeLessThan(24);
    expect(lineBox?.y ?? 0).toBeGreaterThan(844 / 2);
    await line.fill(title);
    await line.press("Enter");
    // Added, and the line keeps the focus for the next one.
    await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
    await expect(line).toBeFocused();
    await expect(line).toHaveValue("");
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  };

  // "Mein Tag".
  await page.goto("/my-day");
  // No word the quick entry reads (B4): "Heute" would become the due day.
  await typeInto("Neue Aufgabe für heute", `Tagesnotiz ${tag}`);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The inbox.
  await page.goto("/inbox");
  await typeInto("Neue Aufgabe", `Eingang ${tag}`);

  // A list.
  await page.goto(`/projects/${listId}`);
  await typeInto("Neue Aufgabe", `Liste ${tag}`);

  // The board: the line names the column in sight, and follows the tabs.
  await page.goto(`/projects/${boardId}`);
  await expect(page.getByRole("textbox", { name: "Neue Aufgabe in Offen" })).toHaveAttribute(
    "placeholder",
    "Aufgabe in „Offen“",
  );
  await page
    .getByRole("toolbar", { name: "Spalten" })
    .getByRole("button", { name: /^In Arbeit/ })
    .click();
  await typeInto("Neue Aufgabe in In Arbeit", `Board ${tag}`);
  await expect(
    page
      .getByRole("group", { name: "Board" })
      .getByRole("region", { name: "In Arbeit", exact: true })
      .getByRole("article"),
  ).toHaveText([new RegExp(`Board ${tag}`)]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
});

test("on a phone the task keeps the field for a comment at its lower edge, and choices come as sheets (V39)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the fixed field and the sheets are for the phone");
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Fenster ${tag}`, visibility: "PRIVATE", kind: "LIST" },
    })
  ).json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${id}/tasks`, {
      data: { title: `Lange Aufgabe ${tag}` },
    })
  ).json()) as { id: string };
  // Long enough that the view has to scroll.
  await account.api.patch(`/api/tasks/${task.id}`, {
    data: {
      description: Array.from({ length: 30 }, (_, n) => `Zeile ${String(n + 1)}`).join("\n\n"),
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/projects/${id}`);
  await page.getByRole("link", { name: new RegExp(`Lange Aufgabe ${tag}`) }).click();
  const panel = taskPanel(page, `Lange Aufgabe ${tag}`);
  await expect(panel).toBeVisible();

  // The field for a comment is in sight without scrolling, at the lower edge of the view.
  const field = panel.getByRole("textbox", { name: "Kommentar schreiben" });
  await expect(field).toBeInViewport({ ratio: 1 });
  const before = await field.boundingBox();
  expect((before?.y ?? 0) + (before?.height ?? 0)).toBeLessThanOrEqual(844);
  expect(before?.y ?? 0).toBeGreaterThan(844 - 140);
  // It stays there while the view scrolls behind it.
  const scroller = panel.locator("[data-panel-scroll]");
  await scroller.evaluate((node) => {
    node.scrollTo({ top: node.scrollHeight / 2, behavior: "instant" });
  });
  expect(await scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(100);
  const after = await field.boundingBox();
  expect(Math.round(after?.y ?? 0)).toBe(Math.round(before?.y ?? -1));
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // A comment is written and sent from there.
  // On a phone the field has an arrow to send (design guide, "Speichern").
  await field.fill("Vom Handy geschrieben");
  await panel.getByRole("button", { name: "Kommentar senden", exact: true }).click();
  await expect(panel.getByText("Vom Handy geschrieben")).toBeVisible();
  await expect(field).toHaveValue("");

  // A choice comes as a sheet from the bottom: here the priority.
  await scroller.evaluate((node) => {
    node.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.getByRole("combobox", { name: "Priorität", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Priorität" });
  await expect(sheet).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  expect((sheetBox?.y ?? 0) + (sheetBox?.height ?? 0)).toBeGreaterThan(844 - 24);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await sheet.getByRole("option", { name: "Hoch", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('[data-detail="priority"] > button')).toContainText("Priorität: Hoch");
});

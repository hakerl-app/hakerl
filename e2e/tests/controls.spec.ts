import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import type { Page } from "@playwright/test";

import { type Account, ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { detailRow, dueField } from "../support/task.js";

// The building blocks of "Gestaltung 2" (design guide, findings): what every page
// relies on is tested here once, in the browser.

test("with a mouse a button is 36 px high and takes a click 3 px above and below its form (V3)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "a fine pointer on a wide screen");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/my-day");
  const button = page.getByRole("button", { name: "Neue Aufgabe" });
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  if (!box) throw new Error("the button has no box");
  expect(Math.round(box.height)).toBe(36);

  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  for (const y of [box.y - 3, box.y + box.height + 3]) {
    await page.mouse.click(box.x + box.width / 2, y);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  // Further away the click goes past it.
  await page.mouse.click(box.x + box.width / 2, box.y - 8);
  await expect(dialog).toBeHidden();
});

test("with a finger a button is 44 px high (V3)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a coarse pointer");
  await page.goto("/settings/profile");
  const button = page.getByRole("button", { name: /speichern/i }).first();
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(Math.round(box?.height ?? 0)).toBe(44);
});

test("a select is a button in the form of a field and is operated with the keyboard alone (V8)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "a keyboard");
  await page.goto("/settings/profile");
  const zone = page.getByRole("combobox", { name: "Zeitzone" });
  await expect(zone).toBeVisible();
  // No select of the browser anywhere on the page.
  await expect(page.locator("select")).toHaveCount(0);
  expect(await zone.evaluate((element) => element.tagName)).toBe("BUTTON");

  await zone.focus();
  await page.keyboard.press("Enter");
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  await expect(zone).toHaveAttribute("aria-expanded", "true");
  // A long list has a search field on top, and the keyboard is in it.
  const search = page.getByRole("combobox", { name: /^Suchen in/ });
  await expect(search).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await page.keyboard.type("vienna");
  await expect(list.getByRole("option")).toHaveText(["Europe/Vienna"]);
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(zone).toHaveText("Europe/Vienna");
  await expect(zone).toBeFocused();

  // Arrow keys walk the list; Escape closes it without a change.
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await expect(list.getByRole("option", { selected: true })).toHaveText("Europe/Vienna");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(zone).toHaveText("Europe/Vienna");
  await expect(zone).toBeFocused();

  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(zone).not.toHaveText("Europe/Vienna");
  // Nothing is saved here: the account is shared with the other tests of this worker, and
  // their dates and reminders count on its time zone.
});

test("on a phone the choices of a select come as a sheet from the bottom (V8)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a small screen");
  await page.goto("/settings/profile");
  const zone = page.getByRole("combobox", { name: "Zeitzone" });
  await zone.click();
  const sheet = page.getByRole("dialog", { name: "Auswählen" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("listbox")).toBeVisible();
  const viewport = page.viewportSize();
  const box = await sheet.boundingBox();
  if (!viewport || !box) throw new Error("the sheet has no box");
  // It lies at the lower edge and takes the width of the screen.
  expect(viewport.height - (box.y + box.height)).toBeLessThanOrEqual(12);
  expect(box.width).toBeGreaterThan(viewport.width - 24);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  await sheet.getByRole("combobox", { name: /^Suchen in/ }).fill("vienna");
  await sheet.getByRole("option", { name: "Europe/Vienna" }).click();
  await expect(sheet).toBeHidden();
  await expect(zone).toHaveText("Europe/Vienna");
});

/** A day for the test account, which lives in Europe/Vienna: today plus so many days. */
function dayInVienna(offsetDays: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

/** A task of its own in a project of its own; `due` as the API takes it. */
async function newTask(
  account: Account,
  title: string,
  due?: { date: string; time?: string },
): Promise<string> {
  const created = await account.api.post("/api/projects", {
    data: { name: `Datum ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  const made = await account.api.post(`/api/projects/${project.id}/tasks`, {
    data: { title, ...(due ? { due } : {}) },
  });
  expect(made.status()).toBe(201);
  return ((await made.json()) as { id: string }).id;
}

test("a date is set with the keyboard alone, and a time after it (V10)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "a keyboard");
  const taskId = await newTask(account, "Termin mit der Tastatur");
  const stored = async () =>
    (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
      dueDate: string | null;
      dueAt: string | null;
    };
  await page.goto(`/tasks/${taskId}`);
  const date = dueField(page);
  // No date or time field of the browser anywhere on the page.
  await expect(page.locator('input[type="date"], input[type="time"]')).toHaveCount(0);
  expect(await date.evaluate((element) => element.tagName)).toBe("BUTTON");
  // Without a due date the row says so (V69).
  await expect(date).toContainText("Fälligkeit: Keine");

  await date.focus();
  await page.keyboard.press("Enter");
  const grid = page.getByRole("grid");
  await expect(grid).toBeVisible();
  // The keyboard starts on today, which is marked.
  const today = page.locator(`[data-date="${dayInVienna(0)}"]`);
  await expect(today).toBeFocused();
  await expect(today).toHaveAttribute("aria-current", "date");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  // One day on and one week on, then Enter.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(`[data-date="${dayInVienna(8)}"]`)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(grid).toHaveCount(0);
  await expect(date).toBeFocused();
  await expect(date).toHaveAttribute("data-value", dayInVienna(8));
  await expect.poll(async () => (await stored()).dueDate).toBe(dayInVienna(8));

  // The time: Tab leads from the day to "Uhrzeit hinzufügen", its field takes the keyboard.
  await page.keyboard.press("Enter");
  await expect(page.locator(`[data-date="${dayInVienna(8)}"]`)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Uhrzeit hinzufügen" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Uhrzeit", { exact: true })).toBeFocused();
  await page.keyboard.type("1430");
  await page.keyboard.press("Enter");
  await expect(grid).toHaveCount(0);
  await expect(date).toHaveAttribute("data-time", "14:30");
  await expect(date).toContainText(", 14:30");
  await expect.poll(async () => (await stored()).dueAt).not.toBeNull();
});

test("on a phone the calendar comes as a sheet with days of 44 px (V10)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a small screen");
  const taskId = await newTask(account, "Termin am Handy");
  await page.goto(`/tasks/${taskId}`);
  const date = dueField(page);
  await date.click();
  const sheet = page.getByRole("dialog", { name: "Fälligkeit" });
  await expect(sheet).toBeVisible();
  const viewport = page.viewportSize();
  const box = await sheet.boundingBox();
  if (!viewport || !box) throw new Error("the sheet has no box");
  expect(viewport.height - (box.y + box.height)).toBeLessThanOrEqual(12);
  const day = await sheet.locator(`[data-date="${dayInVienna(0)}"]`).boundingBox();
  expect(Math.round(day?.height ?? 0)).toBe(44);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await sheet.getByRole("button", { name: "Morgen" }).click();
  await expect(sheet).toBeHidden();
  await expect(date).toContainText("Morgen");
});

test("on a phone the header is low on every page: a long title takes two close lines, at most 76 px (V36, V65)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a small screen");
  const created = await account.api.post("/api/projects", {
    data: {
      name: `Ein Projekt mit einem sehr langen Namen für die Kopfzeile ${Date.now()}`,
      visibility: "PRIVATE",
    },
  });
  const project = (await created.json()) as { id: string };
  await account.api.post(`/api/projects/${project.id}/columns`, { data: { name: "In Arbeit" } });
  const paths = [
    "/my-day",
    "/inbox",
    "/planned",
    "/projects",
    "/projects/new",
    "/folders",
    "/search",
    "/settings/profile",
    "/settings/notifications",
    `/projects/${project.id}`,
    `/projects/${project.id}?ansicht=liste`,
    `/projects/${project.id}/settings`,
    `/projects/${project.id}/archive`,
  ];
  const tall: string[] = [];
  for (const path of paths) {
    await page.goto(path);
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toBeVisible();
    const header = await page.getByRole("banner").boundingBox();
    const heading = await title.boundingBox();
    if (!header || !heading) throw new Error("no header");
    // A long title takes a second line before it is cut (V65), with the lines close together;
    // a third line is cut. A line below it may say whose page it is.
    if (header.height > 76 || heading.height > 56) {
      tall.push(
        `${path}: header ${Math.round(header.height)} px, title ${Math.round(heading.height)} px`,
      );
    }
  }
  expect(tall).toEqual([]);
  // The symbols have no frame and 44 px to touch; nothing reaches beyond the screen.
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  // The bell says in its name how much is unread, so it is found by the start of its name.
  for (const name of [/^Menü öffnen$/, /^Menü des Projekts$/, /^Benachrichtigungen/]) {
    const button = page.getByRole("banner").getByRole("button", { name });
    await expect(button).toBeInViewport();
    expect(
      await button.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.borderTopWidth, style.boxShadow];
      }),
    ).toEqual(["0px", "none"]);
  }
});

test.describe("in an English browser", () => {
  test.use({ locale: "en-US" });

  test("a date reads as everywhere in the app, not in the format of the browser (V10)", async ({
    page,
    account,
  }) => {
    const taskId = await newTask(account, "Termin im englischen Browser", {
      date: "2031-03-14",
      time: "14:00",
    });
    await page.goto(`/tasks/${taskId}`);
    expect(await page.evaluate(() => navigator.language)).toBe("en-US");
    await expect(detailRow(page, "Fälligkeit")).toContainText("Fr., 14. März 2031, 14:00");
    const date = dueField(page);
    await expect(date).toContainText("Fr., 14. März 2031, 14:00");
    await date.click();
    await expect(page.getByRole("grid", { name: "März 2031" })).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveText([
      "Mo",
      "Di",
      "Mi",
      "Do",
      "Fr",
      "Sa",
      "So",
    ]);
    await expect(page.getByLabel("Uhrzeit", { exact: true })).toHaveValue("14:00");
    await expect(page.getByRole("button", { name: "Freitag, 14. März 2031" })).toBeVisible();
  });
});

test.describe("signed in as the admin of the examples", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("outside the sign-in no button is as wide as its form (V2)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "measured at 1440 px");
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const projects = (await (await page.request.get("/api/projects")).json()) as {
      id: string;
      name: string;
    }[];
    const demo = projects.find((project) => project.name === "Kunden-Onboarding");
    expect(demo).toBeDefined();
    const paths = [
      "/my-day",
      "/inbox",
      "/planned",
      "/folders",
      "/projects",
      "/projects/new",
      "/settings/profile",
      "/settings/security",
      "/settings/notifications",
      "/settings/users",
      "/settings/teams",
      "/settings/customers",
      "/settings/labels",
      "/settings/ai",
      "/settings/ai?tab=budget",
      "/settings/ai?tab=models",
      "/settings/system",
      "/settings/export",
      `/projects/${demo?.id ?? ""}`,
      `/projects/${demo?.id ?? ""}/settings`,
    ];
    const wide: string[] = [];
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
      const found = await page.evaluate(() => {
        const out: string[] = [];
        for (const button of document.querySelectorAll<HTMLElement>("main button")) {
          // A select and a date are fields: they may be as wide as their form.
          if (button.getAttribute("role") === "combobox") continue;
          const form = button.closest("form, fieldset, section");
          if (!form) continue;
          const own = button.getBoundingClientRect();
          const around = form.getBoundingClientRect();
          if (own.width > 1 && around.width > 260 && own.width >= around.width - 2) {
            out.push(`${button.textContent.trim()}: ${Math.round(own.width)} px`);
          }
        }
        return out;
      });
      wide.push(...found.map((entry) => `${path} ${entry}`));
    }
    expect(wide).toEqual([]);
  });

  test("no field is wider than 560 px, except the search and the line for something new (V13)", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "measured at 1440 px");
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const projects = (await (await page.request.get("/api/projects")).json()) as {
      id: string;
      name: string;
    }[];
    const demo = projects.find((project) => project.name === "Kunden-Onboarding");
    expect(demo).toBeDefined();
    const board = (await (
      await page.request.get(`/api/projects/${demo?.id ?? ""}/board`)
    ).json()) as { tasks: { id: string; title: string }[] };
    const task = board.tasks[0];
    expect(task).toBeDefined();

    /**
     * Every field in sight that is wider than a form may be: where, which, how wide. A field is
     * what looks like one (the look "field": frame and surface). The title of a task and the
     * rows of its details look like text and rows, not like fields.
     */
    const tooWide = (where: string) =>
      page.evaluate((place) => {
        const fields = document.querySelectorAll<HTMLElement>(".field");
        const out: string[] = [];
        for (const field of fields) {
          // The search and the line for something new may be as wide as their page.
          if (field.closest('[data-quick-field], [role="search"]')) continue;
          if (field instanceof HTMLInputElement && field.type === "search") continue;
          const box = field.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          if (box.width > 560.5) {
            const label =
              field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
                ? field.labels?.[0]?.textContent
                : null;
            const name =
              field.getAttribute("aria-label") ??
              label ??
              field.getAttribute("placeholder") ??
              field.tagName;
            out.push(`${place}: ${name} ${String(Math.round(box.width))} px`);
          }
        }
        return out;
      }, where);
    const wide: string[] = [];
    const visit = async (path: string) => {
      await page.goto(path);
      // (Behind an open dialog the title is out of the reach of screen readers, not gone.)
      await expect(page.locator("header h1")).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
      wide.push(...(await tooWide(path)));
    };

    for (const path of [
      "/my-day",
      "/inbox",
      "/planned",
      "/search?q=Router",
      "/folders",
      "/folders?neu=ordner",
      "/projects/new",
      "/lists/new",
      `/projects/${demo?.id ?? ""}`,
      `/projects/${demo?.id ?? ""}?ansicht=liste`,
      `/projects/${demo?.id ?? ""}/settings`,
      "/settings/appearance",
      "/settings/profile",
      "/settings/notifications",
      "/settings/security",
      "/settings/users",
      "/settings/sign-in",
      "/settings/teams",
      "/settings/customers",
      "/settings/labels",
      "/settings/ai",
      "/settings/ai?tab=budget",
      "/settings/ai?tab=models",
      "/settings/ai?tab=usage",
      "/settings/projects",
      "/settings/system",
    ]) {
      await visit(path);
    }

    // The dialogs for something new.
    for (const [path, button] of [
      ["/settings/users", "Benutzer anlegen"],
      ["/settings/teams", "Team anlegen"],
      ["/settings/customers", "Kunde anlegen"],
      ["/settings/labels", "Label anlegen"],
    ] as const) {
      await visit(path);
      await page.getByRole("button", { name: button }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      wide.push(...(await tooWide(`${path} dialog`)));
    }
    await visit("/my-day");
    await page.getByRole("button", { name: "Neue Aufgabe" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    wide.push(...(await tooWide("Neue Aufgabe")));

    // A task, on its own page and in the panel, with the description open.
    for (const path of [`/tasks/${task?.id ?? ""}`, `/projects/${demo?.id ?? ""}`]) {
      await visit(path);
      if (!path.startsWith("/tasks/")) {
        await page
          .getByRole("link", { name: task?.title ?? "" })
          .first()
          .click();
        await expect(page.getByRole("dialog", { name: task?.title ?? "" })).toBeVisible();
      }
      await page.getByRole("textbox", { name: "Beschreibung" }).click();
      await expect(page.getByRole("textbox", { name: "Beschreibung" })).toBeFocused();
      wide.push(...(await tooWide(`${path} task`)));
      await page.keyboard.press("Escape");
    }
    expect(wide).toEqual([]);
  });

  test("the content starts below the title, on one axis, on every page (V19)", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "measured at 1440 px");
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const projects = (await (await page.request.get("/api/projects")).json()) as {
      id: string;
      name: string;
    }[];
    const demo = projects.find((project) => project.name === "Kunden-Onboarding");
    expect(demo).toBeDefined();
    const paths = [
      "/my-day",
      "/inbox",
      "/planned",
      "/important",
      "/assigned",
      "/folders",
      "/projects",
      "/projects/new",
      "/projects/archived",
      "/search",
      "/settings/profile",
      "/settings/appearance",
      "/settings/users",
      "/settings/ai",
      `/projects/${demo?.id ?? ""}`,
      `/projects/${demo?.id ?? ""}?ansicht=liste`,
      `/projects/${demo?.id ?? ""}/settings`,
      `/projects/${demo?.id ?? ""}/archive`,
    ];
    const off: string[] = [];
    for (const path of paths) {
      await page.goto(path);
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
      const edges = await page.evaluate(() => {
        const heading = document.querySelector("header h1");
        const content = document.querySelector("#main > *");
        return heading && content
          ? {
              title: Math.round(heading.getBoundingClientRect().left),
              content: Math.round(content.getBoundingClientRect().left),
            }
          : null;
      });
      if (!edges || edges.title !== edges.content) off.push(`${path} ${JSON.stringify(edges)}`);
    }
    // The same left edge everywhere: nothing is centred, nothing has a margin of its own.
    expect(off).toEqual([]);
  });

  test("the headings of groups have one look in lists and on the board (V42)", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "measured at 1440 px");
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const projects = (await (await page.request.get("/api/projects")).json()) as {
      id: string;
      name: string;
    }[];
    const demo = projects.find((project) => project.name === "Kunden-Onboarding");
    const looks = new Map<string, string[]>();
    let seen = 0;
    for (const path of [
      "/my-day",
      "/inbox",
      "/planned",
      "/projects",
      "/search?q=Firewall",
      `/projects/${demo?.id ?? ""}`,
      `/projects/${demo?.id ?? ""}?ansicht=liste`,
    ]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
      // Not every page has a group for this account; what there is, is measured.
      await page.waitForLoadState("networkidle");
      const found = await page.evaluate(() =>
        [...document.querySelectorAll("main [data-group-heading]")].map((heading) => {
          const style = getComputedStyle(heading);
          return [
            `${style.fontSize} ${style.fontWeight} ${style.color} ${style.fontFamily.split(",")[0] ?? ""}`,
            heading.textContent.trim().slice(0, 30),
          ] as const;
        }),
      );
      seen += found.length;
      for (const [look, text] of found) {
        looks.set(look, [...(looks.get(look) ?? []), `${path}: ${text}`]);
      }
    }
    // The board with its four columns and the list with its four sections alone make eight.
    expect(seen).toBeGreaterThanOrEqual(8);
    // One look: 14 px, semibold, in the text colour, in the font of the text.
    expect([...looks.keys()], JSON.stringify([...looks.entries()])).toHaveLength(1);
    expect([...looks.keys()][0]).toMatch(/^14px 600 /);
  });

  test("in the header nothing has a frame except 'Filter' (V20)", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "measured at 1440 px");
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(
      (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
    ).toBe(200);
    const projects = (await (await page.request.get("/api/projects")).json()) as {
      id: string;
      name: string;
    }[];
    const demo = projects.find((project) => project.name === "Kunden-Onboarding");
    await page.goto(`/projects/${demo?.id ?? ""}`);
    const header = page.getByRole("banner");
    await expect(header.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    // Title, then the controls of the page, then the search and the bell.
    await expect(header.getByRole("button", { name: "Suchen", exact: true })).toHaveText(/Suchen/);
    const framed = await page.evaluate(() => {
      const out: string[] = [];
      const header = document.querySelector("header");
      for (const element of header?.querySelectorAll<HTMLElement>("button, a, input") ?? []) {
        const style = getComputedStyle(element);
        const border = ["Top", "Right", "Bottom", "Left"].some(
          (side) =>
            Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0,
        );
        // A ring drawn as a shadow is a frame too.
        if (border || style.boxShadow !== "none") {
          out.push(element.textContent.trim() || (element.getAttribute("aria-label") ?? ""));
        }
      }
      return out;
    });
    expect(framed).toEqual(["Filter"]);
    // The header itself has no line and no area: it stands on the page.
    expect(
      await header.evaluate((element) => {
        const style = getComputedStyle(element);
        return [style.borderBottomWidth, style.backgroundColor];
      }),
    ).toEqual(["0px", "rgba(0, 0, 0, 0)"]);
  });
});

test.describe("motion (V50)", () => {
  /** The longest transition and animation of every element and its pseudo-elements, in ms. */
  const longestMotion = (page: Page) =>
    page.evaluate(() => {
      const toMs = (value: string) =>
        Math.max(
          0,
          ...value.split(",").map((part) => {
            const text = part.trim();
            const number = Number.parseFloat(text);
            if (Number.isNaN(number)) return 0;
            return text.endsWith("ms") ? number : number * 1000;
          }),
        );
      let longest = { ms: 0, what: "" };
      for (const element of document.querySelectorAll("*")) {
        for (const pseudo of [null, "::before", "::after"]) {
          const style = getComputedStyle(element, pseudo);
          const ms = Math.max(toMs(style.transitionDuration), toMs(style.animationDuration));
          if (ms > longest.ms) {
            longest = {
              ms,
              what: `${element.tagName.toLowerCase()}${pseudo ?? ""}.${String(element.getAttribute("class")).slice(0, 80)}`,
            };
          }
        }
      }
      return longest;
    });

  test("states change at 150 ms, windows open at 220 ms", async ({ page, account }) => {
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Bewegung ${Date.now()}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title: "Gleitet" } });
    await page.goto(`/projects/${id}`);
    await page.getByRole("link", { name: "Gleitet" }).click();
    const panel = page.getByRole("dialog", { name: "Gleitet" });
    await expect(panel).toBeVisible();
    // The tokens the motion of the app is made of (design guide, "Zustände und Bewegung").
    // (The build writes them short, ".15s" for 150 ms: compared as numbers.)
    const tokens = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const read = (name: string) => style.getPropertyValue(name).trim();
      const ms = (value: string) =>
        value.endsWith("ms") ? Number.parseFloat(value) : Number.parseFloat(value) * 1000;
      return {
        state: ms(read("--dur-state")),
        open: ms(read("--dur-open")),
        move: ms(read("--dur-move")),
        curve: (read("--ease-soft").match(/[\d.]+/g) ?? []).map(Number),
      };
    });
    expect(tokens).toEqual({ state: 150, open: 220, move: 280, curve: [0.2, 0.8, 0.2, 1] });
    // Something moves at all, and nothing takes longer than a window opening or a card gliding.
    const longest = await longestMotion(page);
    expect(longest.ms, longest.what).toBeGreaterThan(0);
    expect(longest.ms, longest.what).toBeLessThanOrEqual(280);
  });

  test("with „Bewegung reduzieren“ nothing moves longer than 10 ms, only the state changes", async ({
    page,
    account,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { id } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Ruhig ${Date.now()}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    await account.api.post(`/api/projects/${id}/tasks`, { data: { title: "Steht still" } });
    const pages = ["/my-day", `/projects/${id}`, "/settings/appearance"];
    for (const path of pages) {
      await page.goto(path);
      await expect(page.locator("header h1")).toBeVisible();
      const longest = await longestMotion(page);
      expect(longest.ms, `${path}: ${longest.what}`).toBeLessThanOrEqual(10);
    }
    // A window that opens, a menu, a sheet: the same.
    await page.goto(`/projects/${id}`);
    await page.getByRole("link", { name: "Steht still" }).click();
    await expect(page.getByRole("dialog", { name: "Steht still" })).toBeVisible();
    const inPanel = await longestMotion(page);
    expect(inPanel.ms, inPanel.what).toBeLessThanOrEqual(10);
    // Ticked off: the state changes at once, the box is ticked.
    const box = page.getByRole("checkbox", { name: "Erledigt", exact: true });
    await box.click();
    await expect(box).toBeChecked();
    const afterTick = await longestMotion(page);
    expect(afterTick.ms, afterTick.what).toBeLessThanOrEqual(10);
  });
});

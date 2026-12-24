import type { APIRequestContext, Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The form (E5, plan step 9): the owner of a private project sets up its form
// in the settings. A colleague without any access to the project opens the address, sends a
// request and sees that it arrived – and nothing of the project. The owner finds the request
// as a task on the board. On desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

/** A new member made by the admin, signed in with a password of their own. */
async function newColleague(
  playwright: { request: { newContext: (options: object) => Promise<APIRequestContext> } },
  baseURL: string | undefined,
  tag: string,
): Promise<APIRequestContext> {
  const options = { ...(baseURL ? { baseURL } : {}), extraHTTPHeaders: CSRF };
  const admin = await playwright.request.newContext(options);
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const email = `e2e-formular-${tag}@hakerl.example`;
  const created = await admin.post("/api/users", { data: { email, name: "Sara Test" } });
  expect(created.status()).toBe(201);
  const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
  await admin.dispose();
  const api = await playwright.request.newContext(options);
  expect(
    (await api.post("/api/auth/login", { data: { email, password: temporaryPassword } })).status(),
  ).toBe(200);
  expect(
    (
      await api.post("/api/auth/password", {
        data: { currentPassword: temporaryPassword, newPassword: "e2e-eigenes-passwort" },
      })
    ).status(),
  ).toBe(200);
  return api;
}

for (const scheme of ["light", "dark"] as const) {
  test(`a colleague without access sends a request through the form (E5, ${scheme})`, async ({
    page,
    account,
    browser,
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const use = testInfo.project.use;
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (on: Page, where: string) => {
      await settle(on);
      await expectNoAccessibilityViolations(on);
      expect(await tooSmallTargets(on), where).toEqual([]);
      expect(await pageOverflow(on), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(on, where));
    };
    const tag = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    const projectName = `Anfragen ${tag}`;
    const { id: projectId } = (await (
      await account.api.post("/api/projects", {
        data: { name: projectName, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };

    // The owner sets the form up.
    await page.goto(`/projects/${projectId}/settings`);
    const section = page.getByRole("region", { name: "Formular" });
    await expect(section.getByRole("heading", { name: "Noch kein Formular" })).toBeVisible();
    await check(page, "Formular, leer");
    await section.getByRole("button", { name: "Formular einrichten" }).click();
    const dialog = page.getByRole("dialog", { name: "Formular einrichten" });
    await dialog.getByRole("textbox", { name: "Titel" }).fill("IT-Anfrage");
    await dialog
      .getByRole("textbox", { name: "Einleitung" })
      .fill("Was brauchst du von der IT? Wir melden uns.");
    await dialog.getByRole("checkbox", { name: "Fälligkeit" }).check();
    await check(page, "Formular einrichten");
    await dialog.getByRole("button", { name: "Einrichten" }).click();
    await expect(dialog).toBeHidden();
    await expect(section.getByRole("switch", { name: "Formular an" })).toBeChecked();
    const link = section.locator("[data-form-address]");
    await expect(link).toHaveText(/\/forms\/[A-Za-z0-9_-]{32}$/);
    await check(page, "Formular eingerichtet");
    const address = new URL((await link.textContent()) ?? "").pathname;

    // The colleague has no access to the project, only the address.
    const colleague = await newColleague(playwright, use.baseURL, tag);
    const context = await browser.newContext({
      ...(use.baseURL ? { baseURL: use.baseURL } : {}),
      ...(use.viewport ? { viewport: use.viewport } : {}),
      ...(use.isMobile ? { isMobile: true, hasTouch: true } : {}),
      ...(use.userAgent ? { userAgent: use.userAgent } : {}),
      ...(use.locale ? { locale: use.locale } : {}),
      ...(use.timezoneId ? { timezoneId: use.timezoneId } : {}),
      colorScheme: scheme,
      storageState: await colleague.storageState(),
    });
    const sara = await context.newPage();
    await sara.goto(address);
    await expect(sara.getByRole("heading", { level: 1, name: "IT-Anfrage" })).toBeVisible();
    await expect(sara.getByText("Was brauchst du von der IT? Wir melden uns.")).toBeVisible();
    await expect(sara.locator("body")).not.toContainText(projectName);
    await check(sara, "Anfrage, leer");
    // Without a title nothing goes out.
    await sara.getByRole("button", { name: "Anfrage senden" }).click();
    await expect(sara.getByText("Bitte schreib kurz, worum es geht.")).toBeVisible();
    await expect(sara.getByRole("textbox", { name: "Worum geht es?" })).toBeFocused();
    await sara.getByRole("textbox", { name: "Worum geht es?" }).fill("Drucker im 2. Stock");
    await sara.getByRole("textbox", { name: "Beschreibung" }).fill("Er zieht kein Papier ein.");
    const due = sara.getByRole("combobox", { name: "Bis wann?" });
    await due.click();
    await sara.getByRole("dialog").getByRole("button", { name: "Morgen" }).click();
    await expect(due).toContainText("Morgen");
    await check(sara, "Anfrage, ausgefüllt");
    await sara.getByRole("button", { name: "Anfrage senden" }).click();
    const sent = sara.locator("[data-form-sent]");
    await expect(sent.getByRole("heading", { name: "Anfrage gesendet" })).toBeVisible();
    await expect(sent).toContainText("„Drucker im 2. Stock“ ist angekommen");
    await check(sara, "Anfrage gesendet");

    // The owner finds the request as a task on the board.
    await page.goto(`/projects/${projectId}`);
    const card = page.getByRole("article", { name: "Drucker im 2. Stock" });
    await expect(card).toBeVisible();
    await check(page, "Board mit der Anfrage");
    const board = (await (await account.api.get(`/api/projects/${projectId}/board`)).json()) as {
      tasks: { id: string; title: string; dueDate: string | null; dueAt: string | null }[];
    };
    const task = board.tasks.find((item) => item.title === "Drucker im 2. Stock");
    if (!task) throw new Error("the request is no task");
    // „Morgen“ as a day without a time.
    expect(task.dueDate).toBe(
      new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(
        new Date(Date.now() + 24 * 60 * 60 * 1000),
      ),
    );
    expect(task.dueAt).toBeNull();
    const history = (await (await account.api.get(`/api/tasks/${task.id}/history`)).json()) as {
      entries: { kind: string; via: { kind: string; name: string | null } | null }[];
    };
    expect(history.entries.find((entry) => entry.kind === "CREATED")?.via).toEqual({
      kind: "FORM",
      name: "IT-Anfrage",
    });

    // The colleague sees nothing of it: neither the project nor the task.
    expect((await colleague.get(`/api/projects/${projectId}`)).status()).toBe(404);
    expect((await colleague.get(`/api/tasks/${task.id}`)).status()).toBe(404);
    await sara.goto(`/tasks/${task.id}`);
    await expect(sara.locator("body")).not.toContainText("Drucker im 2. Stock");
    await expect(sara.locator("body")).not.toContainText(projectName);

    // Switched off, the address leads nowhere.
    await page.goto(`/projects/${projectId}/settings`);
    // The switch follows the answer of the server.
    await section.getByRole("switch", { name: "Formular an" }).click();
    await expect(section.getByRole("switch", { name: "Formular an" })).not.toBeChecked();
    await sara.goto(address);
    await expect(
      sara.getByText("Dieses Formular gibt es nicht, oder es ist ausgeschaltet."),
    ).toBeVisible();
    await check(sara, "Formular aus");

    await context.close();
    await colleague.dispose();
    if (measure) checkInventory(all);
  });
}

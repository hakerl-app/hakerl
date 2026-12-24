import type { Page } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { share, underWorker } from "../support/share.js";

// Sharing into the installed app (H3, plan step 15): the system posts title,
// text and address to /share; the service worker keeps them and leads to /share?id=…, where
// "Neue Aufgabe" proposes the task. Also signed out, and with a temporary password between.

interface InboxTask {
  title: string;
  dueDate: string | null;
  assignees: unknown[];
}

/** The tasks in the inbox of the person signed in on the page. */
async function inboxTasks(page: Page): Promise<InboxTask[]> {
  const inbox = (await (await page.request.get("/api/inbox")).json()) as { id: string };
  const board = (await (await page.request.get(`/api/projects/${inbox.id}/board`)).json()) as {
    tasks: InboxTask[];
  };
  return board.tasks;
}

for (const scheme of ["light", "dark"] as const) {
  test(`a share becomes a task in the inbox after the question (H3, ${scheme})`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    const tag = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    await underWorker(page, "/inbox");

    await share(page, {
      title: `Artikel ${tag}`,
      text: "Lesenswert",
      url: "https://example.com/a",
    });
    const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
    await expect(dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" })).toHaveValue(
      `Artikel ${tag}`,
    );
    await expect(dialog.getByRole("group", { name: "Beschreibung" })).toContainText("Lesenswert");
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect
      .poll(async () => (await inboxTasks(page)).map((task) => task.title))
      .toContain(`Artikel ${tag}`);

    // Foreign text names no project and no person, and no day unless asked for.
    await share(page, { title: `Bericht ${tag} #Kunden-Onboarding @Erika morgen` });
    await page
      .getByRole("dialog", { name: "Neue Aufgabe" })
      .getByRole("button", { name: "Anlegen" })
      .click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect
      .poll(async () =>
        (await inboxTasks(page)).find((task) => task.title.startsWith(`Bericht ${tag}`)),
      )
      .toMatchObject({
        title: `Bericht ${tag} #Kunden-Onboarding @Erika morgen`,
        dueDate: null,
        assignees: [],
      });
  });
}

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a share waits through the sign-in and a temporary password (H3)", async ({
    page,
    baseURL,
    playwright,
  }) => {
    test.setTimeout(120_000);
    const options = baseURL ? { baseURL } : {};
    // A new person with a temporary password, made by the admin.
    const admin = await playwright.request.newContext(options);
    expect((await admin.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status()).toBe(
      200,
    );
    const email = `teilen-${String(Date.now())}@hakerl.example`;
    const created = await admin.post("/api/users", {
      data: { email, name: "Tilda Teilen" },
      headers: CSRF,
    });
    expect(created.status()).toBe(201);
    const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
    await admin.dispose();

    await underWorker(page, "/login");
    await share(page, { text: "Notiz vom Handy\nmit zweiter Zeile" });
    // Signed out: the sign-in comes first, then the page of the share again.
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await page.getByLabel("E-Mail-Adresse").fill(email);
    await page.getByLabel("Passwort", { exact: true }).fill(temporaryPassword);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Passwort ändern" })).toBeVisible();
    await page.getByLabel("Neues Passwort", { exact: true }).fill("ein-eigenes-passwort-1");
    await page.getByLabel("Neues Passwort wiederholen").fill("ein-eigenes-passwort-1");
    await page.getByRole("button", { name: "Passwort speichern" }).click();
    const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
    await expect(dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" })).toHaveValue(
      "Notiz vom Handy",
    );
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect
      .poll(async () => (await inboxTasks(page)).map((task) => task.title))
      .toEqual(["Notiz vom Handy"]);
  });
});

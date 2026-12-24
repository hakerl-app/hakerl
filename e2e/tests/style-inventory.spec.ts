import { atRest } from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { appPages } from "../support/pages.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";
import { unfoldDetails } from "../support/task.js";

// V53: the style inventory. The test visits every page and every important state, collects
// the computed look of all buttons, fields, headings and labels, and compares it with the
// looks the building blocks allow (design guide, "Gestaltung 2"). An unknown look fails
// the test, with the page and the text of the element. It also counts what the measurement
// of 27 November 2026 counted (findings, "Messung"): font sizes, radii, choice
// fields and boxes of the browser.
//
// With STYLE_INVENTORY=list the test writes every look it finds instead of failing, to see
// what a new building block looks like before it is added to support/style-inventory.ts. The
// surfaces of the AI and of Phase 8c are measured in tests/ai-settings.spec.ts, with the AI on.

test("every button, field, heading and label has a look of a building block (V53)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "measured at 1440 px, as the measurement was");
  test.setTimeout(240_000);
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
  const project = demo?.id ?? "";
  const board = (await (await page.request.get(`/api/projects/${project}/board`)).json()) as {
    tasks: { id: string; title: string }[];
  };
  const task = board.tasks[0];

  const all: Inventory[] = [];
  const settle = async () => {
    await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
    // Nothing is still fading in. Movement without an end (the calm pulse of J6) is no
    // fading in.
    await atRest(page);
  };
  const take = async (where: string) => {
    // The pointer stays where it clicked last: away with it, a look is measured at rest.
    await page.mouse.move(0, 0);
    await settle();
    all.push(await collect(page, where));
  };
  const visit = async (path: string) => {
    await page.goto(path);
    await expect(page.locator("header h1")).toBeVisible();
    await take(path);
  };

  for (const path of appPages(project)) {
    await visit(path);
  }

  // The board with its filter, the menu of the project and the menu of a column.
  await visit(`/projects/${project}`);
  await page.getByRole("banner").getByRole("button", { name: "Filter", exact: true }).click();
  await take("Board, Filter");
  await page.keyboard.press("Escape");
  await page.getByRole("banner").getByRole("button", { name: "Menü des Projekts" }).click();
  await take("Board, Menü des Projekts");
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: /^Menü der Spalte/ })
    .first()
    .click();
  await take("Board, Menü der Spalte");
  await page.keyboard.press("Escape");

  // The dialogs.
  for (const [path, button] of [
    ["/settings/users", "Benutzer anlegen"],
    ["/settings/teams", "Team anlegen"],
    ["/settings/customers", "Kunde anlegen"],
    ["/settings/labels", "Label anlegen"],
  ] as const) {
    await visit(path);
    await page.getByRole("button", { name: button }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await take(`${path}, Dialog ${button}`);
  }
  await visit("/my-day");
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog", { name: "Neue Aufgabe", exact: true })).toBeVisible();
  await take("Neue Aufgabe");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+K");
  await page.keyboard.type("Router");
  await expect(page.getByRole("dialog", { name: "Suchen und Befehle" })).toBeVisible();
  await take("Befehlssuche");
  await page.keyboard.press("Escape");

  // A task in the panel, with each of its popups.
  await visit(`/projects/${project}`);
  await page
    .getByRole("main")
    .getByRole("link", { name: task?.title ?? "", exact: true })
    .click();
  const panel = page.getByRole("dialog", { name: task?.title ?? "" });
  await expect(panel).toBeVisible();
  await take("Aufgabe");
  await unfoldDetails(page);
  await take("Aufgabe, alle Angaben");
  for (const detail of [
    /^Fälligkeit/,
    /^Priorität/,
    /^(Labels|Label hinzufügen)/,
    /^(Zuständig|Zuständige hinzufügen|Person zuweisen)/,
    /^(Wiederholung|Wiederholung hinzufügen)/,
    /^(Erinnerungen|Erinnerung hinzufügen)/,
  ]) {
    const opener = panel.getByRole("button", { name: detail }).first();
    if ((await opener.count()) === 0) continue;
    await opener.click();
    await take(`Aufgabe, ${detail.source}`);
    await page.keyboard.press("Escape");
  }
  await panel.getByRole("textbox", { name: "Beschreibung" }).click();
  await take("Aufgabe, Beschreibung offen");
  await page.keyboard.press("Escape");

  // Signing in, and the first sign-in with a temporary password.
  const email = `inventar-${String(Date.now())}@hakerl.example`;
  const created = (await (
    await page.request.post("/api/users", {
      headers: CSRF,
      data: { email, name: "Inge Inventar", role: "MEMBER" },
    })
  ).json()) as { temporaryPassword: string };
  await page.request.post("/api/auth/logout", { headers: CSRF });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Anmelden" })).toBeVisible();
  await take("/login");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort").fill(created.temporaryPassword);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Passwort ändern" })).toBeVisible();
  await take("/change-password");

  checkInventory(all);
});

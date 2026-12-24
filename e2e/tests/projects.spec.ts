import type { APIRequestContext } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { CSRF, expect, MEMBER, SEED_PASSWORD, test } from "../support/fixtures.js";
import { doneSign, expectColumns } from "../support/board.js";
import { walkTo } from "../support/project-menu.js";
import { choose } from "../support/select.js";

// Visibility and roles in the interface (D1, D2, D11; spec 4.1), checked from the
// point of view of other users through the API.

const TOM = { email: "tom.berger@hakerl.example", password: SEED_PASSWORD };

test("a private project is shared with a person, then opened to everybody", async ({
  page,
  playwright,
  baseURL,
}, testInfo) => {
  const signIn = async (credentials: {
    email: string;
    password: string;
  }): Promise<APIRequestContext> => {
    const context = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
    });
    expect((await context.post("/api/auth/login", { data: credentials })).status()).toBe(200);
    return context;
  };
  const max = await signIn(MEMBER);
  const tom = await signIn(TOM);
  const name = `Privat ${testInfo.project.name} ${Date.now()}`;

  // Create, from the plus in the sidebar (U9): the visibility is chosen right here and starts
  // with Privat.
  await page.goto("/my-day");
  if (testInfo.project.name === "phone") {
    await page.getByRole("button", { name: "Menü öffnen" }).click();
  }
  await page
    .getByRole("navigation", { name: "Hauptmenü" })
    .getByRole("button", { name: "Neu", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Neues Projekt" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Neues Projekt" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Privat/ })).toBeChecked();
  await expect(page.getByText("Für die Arbeit im Team, mit Board und Spalten.")).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.getByLabel("Name des Projekts").fill(name);
  await page.getByRole("button", { name: "Projekt anlegen" }).click();

  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page).toHaveTitle(`${name} – Hakerl`);
  // A new project stands there as a board with three columns; the last is its done column (U6).
  await expect(page.getByRole("group", { name: "Board" })).toBeVisible();
  await expectColumns(page, ["Offen", "In Arbeit", "Erledigt"]);
  await expect(doneSign(page, "Erledigt")).toBeAttached();
  // The board is the look that is chosen: in the switch of the header, or on a phone in the
  // row below the title.
  if (testInfo.project.name === "phone") {
    await expect(page.getByRole("button", { name: "Ansicht: Board", exact: true })).toBeVisible();
  } else {
    await expect(page.getByRole("banner").getByRole("radio", { name: "Board" })).toBeChecked();
  }
  const projectId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  expect(projectId).toMatch(/^[0-9a-f-]{36}$/);
  // Below the tasks stands nothing else: details and sharing are in the settings, reached
  // from the menu of the project (U4), here by keyboard.
  await expect(page.getByRole("main").getByRole("region", { name: "Freigabe" })).toHaveCount(0);
  const trigger = page
    .getByRole("banner")
    .getByRole("button", { name: "Menü des Projekts", exact: true });
  // After Escape the menu gives the focus back a moment later; Enter goes to the button then.
  await trigger.focus();
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  // With the arrow keys to the entry, as a keyboard user goes; "Neue Spalte" stands
  // before it, and on a phone the looks and the filter as well.
  await walkTo(page, page.getByRole("menu"), "Einstellungen");
  await expect(page.getByRole("heading", { level: 1, name: "Einstellungen" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/settings$`));
  await expect(page).toHaveTitle(`Einstellungen – ${name} – Hakerl`);
  await expect(page.getByText("Noch keine Freigaben.")).toBeVisible();

  // The name saves by itself when its field is left, or with Enter (V11): no button for it,
  // and after a reload the new name is there.
  const nameField = page.getByLabel("Name des Projekts");
  await expect(page.getByRole("button", { name: /Name speichern/ })).toHaveCount(0);
  await nameField.fill(`${name} B`);
  await nameField.press("Tab");
  await expect(page.getByRole("main").getByText("Gespeichert", { exact: true })).toBeVisible();
  await page.reload();
  await expect(nameField).toHaveValue(`${name} B`);
  await nameField.fill(name);
  await nameField.press("Enter");
  await expect(page.getByRole("main").getByText("Gespeichert", { exact: true })).toBeVisible();
  await page.reload();
  await expect(nameField).toHaveValue(name);
  // Every label of the page stands once (V17): "Sichtbarkeit" only where the owner sets it.
  const labels = await page
    .locator("main dt, main legend, main .field-label")
    .evaluateAll((nodes) => nodes.map((node) => node.textContent));
  expect(labels).toContain("Sichtbarkeit");
  expect(labels.filter((label, place) => labels.indexOf(label) !== place)).toEqual([]);

  // Nobody else sees it: not in the list, and the address answers "not found".
  const listed = async (api: APIRequestContext) =>
    ((await (await api.get("/api/projects")).json()) as { id: string; role: string }[]).find(
      (project) => project.id === projectId,
    );
  expect(await listed(max)).toBeUndefined();
  expect((await max.get(`/api/projects/${projectId}`)).status()).toBe(404);

  // Share with Max, read only.
  const addPerson = page.getByRole("group", { name: "Person hinzufügen" });
  await choose(addPerson.getByLabel("Person", { exact: true }), "Max Steiner");
  await choose(addPerson.getByLabel("Rolle"), "Nur lesen");
  await addPerson.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(page.getByRole("combobox", { name: "Rolle von Max Steiner" })).toHaveAttribute(
    "data-value",
    "READ",
  );

  expect(await listed(max)).toMatchObject({ role: "READ" });
  expect(
    (await max.patch(`/api/projects/${projectId}`, { data: { name: "Gekapert" } })).status(),
  ).toBe(403);
  expect(await listed(tom)).toBeUndefined();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Open it to everybody: now Tom sees and may edit it.
  // The radio follows the saved state, so click and wait instead of check().
  await page.getByRole("radio", { name: "Team", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Team", exact: true })).toBeChecked();
  await expect(page.getByLabel("Rolle für alle Benutzer")).toHaveAttribute("data-value", "EDIT");
  expect(await listed(tom)).toMatchObject({ role: "EDIT" });

  // Back to private and without the share: gone for both.
  await page.getByRole("radio", { name: "Privat", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Privat", exact: true })).toBeChecked();
  await expect(page.getByLabel("Rolle für alle Benutzer")).toHaveCount(0);
  await page.getByRole("button", { name: "Entfernen: Max Steiner" }).click();
  await expect(page.getByText("Noch keine Freigaben.")).toBeVisible();
  expect(await listed(max)).toBeUndefined();
  expect(await listed(tom)).toBeUndefined();

  // Back to the project by the link above the settings.
  await page.getByRole("link", { name: `Zurück zu ${name}` }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  // The project appears in the owner's navigation.
  const menuButton = page.getByRole("button", { name: "Menü öffnen" });
  if (await menuButton.isVisible()) await menuButton.click();
  await expect(
    page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name }),
  ).toBeVisible();

  await max.dispose();
  await tom.dispose();
});

test("a project the user has no access to looks like one that does not exist", async ({ page }) => {
  await page.goto("/projects/018f0000-0000-7000-8000-000000000000");
  await expect(
    page.getByText("Dieses Projekt gibt es nicht, oder du hast keinen Zugriff darauf."),
  ).toBeVisible();
});

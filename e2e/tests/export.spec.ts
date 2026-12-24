import { readFile } from "node:fs/promises";

import { expect, test } from "../support/fixtures.js";
import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";

// Export (F1): a project from its menu, everything from Einstellungen → Export. The files
// are what the browser saves; their content is tested in apps/api/test/export.http.spec.ts.

test("a project is exported from its menu, everything from the settings (F1)", async ({
  page,
  account,
}, testInfo) => {
  const name = `Export ${testInfo.project.name} ${Date.now()}`;
  const created = await account.api.post("/api/projects", {
    data: { name, visibility: "PRIVATE" },
  });
  const { id } = (await created.json()) as { id: string };
  await account.api.post(`/api/projects/${id}/tasks`, {
    data: { title: "Router tauschen; mit Strichpunkt", due: { date: "2026-12-01" } },
  });

  // The project as a table for a spreadsheet.
  await page.goto(`/projects/${id}`);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Menü des Projekts", exact: true })
    .click();
  const [csv] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Als CSV exportieren" }).click(),
  ]);
  expect(csv.suggestedFilename()).toMatch(/^hakerl-export-.*-\d{4}-\d{2}-\d{2}\.csv$/);
  const table = await readFile(await csv.path(), "utf8");
  expect(table.charCodeAt(0)).toBe(0xfeff);
  expect(table).toContain("Projekt;Art;Spalte;Titel;");
  expect(table).toContain(`${name};Projekt;Offen;"Router tauschen; mit Strichpunkt"`);
  expect(table).toContain(";2026-12-01;");

  // Everything the user can read, as JSON.
  await page.goto("/settings/export");
  await expect(page.getByRole("heading", { level: 2, name: "Export" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  const [json] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Als JSON herunterladen" }).click(),
  ]);
  expect(json.suggestedFilename()).toMatch(/^hakerl-export-\d{4}-\d{2}-\d{2}\.json$/);
  const file = JSON.parse(await readFile(await json.path(), "utf8")) as {
    version: number;
    exportedBy: { name: string };
    projects: { name: string; tasks: { title: string }[] }[];
  };
  expect(file.version).toBe(1);
  expect(file.exportedBy.name).toBe("Erika Test");
  expect(file.projects.find((project) => project.name === name)?.tasks).toMatchObject([
    { title: "Router tauschen; mit Strichpunkt" },
  ]);
  // The page is still there: a download does not leave it.
  await expect(page.getByRole("link", { name: "Als CSV herunterladen" })).toBeVisible();
});

test("the page Export points to the import, which opens at „Aus Datei“ (V62)", async ({ page }) => {
  await page.goto("/settings/export");
  await expect(page.getByRole("heading", { level: 3, name: "Importieren" })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  // Its looks are measured with every other page in tests/style-inventory.spec.ts (V53).
  await page.getByRole("link", { name: "Projekt aus Datei anlegen" }).click();
  await expect(page).toHaveURL(/\/projects\/new\?weg=datei$/);
  await expect(page.getByRole("radio", { name: "Aus Datei" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Datei wählen" })).toBeVisible();
});

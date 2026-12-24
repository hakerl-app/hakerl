import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { AI_STAND_IN, expect, test } from "../support/fixtures.js";

// D10 in the browser: the owner of a project sets the address of a Teams workflow in the
// settings of the project and sends a test message. No message leaves the test: the API runs
// with DELIVERY_STUB=1.
test("the owner sets up the Teams channel of a project and sends a test message (D10)", async ({
  page,
  account,
}, testInfo) => {
  test.skip(!AI_STAND_IN, "needs the API of the tests, which sends nothing");
  const { id } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Teams ${testInfo.project.name} ${String(Date.now())}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };

  await page.goto(`/projects/${id}/settings`);
  const section = page.getByRole("region", { name: "Teams-Kanal" });
  await expect(section.getByText("Kein Teams-Kanal eingerichtet.")).toBeVisible();
  await expect(section).toContainText("Alle im Kanal sehen Titel, Projekt und Fälligkeit.");
  const field = section.getByRole("textbox", { name: "Adresse des Teams-Workflows" });
  await field.fill(
    "https://prod-12.westeurope.logic.azure.com/workflows/e2e/triggers/manual/paths/invoke?sig=abcd",
  );
  await field.press("Enter");
  await expect(section.getByText(/^Eingerichtet, die Adresse endet auf …abcd/)).toBeVisible();
  await expect(
    section.getByRole("textbox", { name: "Neue Adresse des Teams-Workflows" }),
  ).toHaveValue("");
  await section.getByRole("button", { name: "Test-Nachricht senden" }).click();
  await expect(section.getByText(/Die Test-Nachricht ist unterwegs/)).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // The switches for it stand in the own notifications now.
  await page.goto("/settings/notifications");
  const teams = page.getByRole("group", { name: "Teams-Kanal" });
  await expect(teams.getByRole("switch", { name: "Neue Aufgabe im Teams-Kanal" })).toBeChecked();
});

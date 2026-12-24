import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { closeFilter, expectFilterCount, openFilter } from "../support/project-menu.js";
import { choose } from "../support/select.js";

// Own fields in the table and the filter (A15, plan step 11): a field is a
// column to switch on, a number adds up below the table, a choice filters by several of its
// values. On desktop and phone.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

interface Field {
  readonly id: string;
  readonly name: string;
  readonly options: readonly { readonly id: string; readonly name: string }[];
}

test("own fields are columns of the table and parts of the filter (A15)", async ({
  page,
  account,
}, testInfo) => {
  test.setTimeout(120_000);
  const check = async (where: string) => {
    await settle(page);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page), where).toEqual([]);
    expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
  };
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: {
        name: `Felder ${testInfo.project.name} ${String(Date.now())}`,
        visibility: "PRIVATE",
      },
    })
  ).json()) as { id: string };
  await account.api.post(`/api/projects/${projectId}/fields`, {
    data: { name: "Aufwand", kind: "NUMBER" },
  });
  const fields = (await (
    await account.api.post(`/api/projects/${projectId}/fields`, {
      data: { name: "Status", kind: "CHOICE", options: ["Offen", "Zugesagt", "Abgelehnt"] },
    })
  ).json()) as Field[];
  const effort = fields.find((field) => field.name === "Aufwand");
  const status = fields.find((field) => field.name === "Status");
  if (!effort || !status) throw new Error("The fields are missing");
  const option = (name: string) => status.options.find((entry) => entry.name === name)?.id;
  const values: [string, Record<string, unknown>][] = [
    ["Router", { [effort.id]: 2.5, [status.id]: option("Zugesagt") }],
    ["Switch", { [effort.id]: 1.25, [status.id]: option("Offen") }],
    ["Kabel", {}],
  ];
  for (const [title, entry] of values) {
    const { id } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title } })
    ).json()) as { id: string };
    await account.api.patch(`/api/tasks/${id}`, { data: { fields: entry } });
  }

  await page.goto(`/projects/${projectId}?ansicht=tabelle`);
  const table = page.getByRole("table");
  await expect(table.getByRole("row", { name: /Router/ })).toBeVisible();
  await page.getByRole("button", { name: "Spalten", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByText("Eigene Felder")).toBeVisible();
  await menu.getByRole("menuitemcheckbox", { name: "Aufwand" }).click();
  await menu.getByRole("menuitemcheckbox", { name: "Status" }).click();
  await check("Spalten mit Feldern");
  await page.keyboard.press("Escape");
  await expect(table.getByRole("columnheader", { name: /^Status/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Router/ })).toContainText("2,5");
  await expect(table.getByRole("row", { name: /Router/ })).toContainText("Zugesagt");
  await expect(table.getByRole("row", { name: /^Summe/ })).toContainText("3,75");

  // A choice sorts in the order of its values: "Offen" before "Zugesagt", nothing last.
  await table.getByRole("button", { name: "Status" }).click();
  await expect(table.getByRole("rowheader")).toHaveText(["Switch", "Router", "Kabel", "Summe"]);
  await check("Tabelle mit Feldern");

  // The filter: one or more values of the choice.
  const filters = await openFilter(page);
  await filters.getByRole("combobox", { name: "Status" }).click();
  const list = page.getByRole("listbox", { name: "Status" });
  await list.getByRole("option", { name: "Zugesagt" }).click();
  await list.getByRole("option", { name: "Ohne Wert" }).click();
  await expect(list.getByRole("option", { name: "Zugesagt" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await check("Feldfilter offen");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await closeFilter(page);
  await expect(table.getByRole("rowheader")).toHaveText(["Router", "Kabel", "Summe"]);
  await expect(table.getByRole("row", { name: /^Summe/ })).toContainText("2,5");
  await expectFilterCount(page, 1);
  const chip = page.getByRole("button", { name: "Status: Zugesagt oder ohne Wert entfernen" });
  await expect(chip).toBeVisible();
  await check("Tabelle gefiltert");
  await chip.click();
  await expect(table.getByRole("rowheader")).toHaveText(["Switch", "Router", "Kabel", "Summe"]);

  // The list in sections by the choice: its values in their order, "Ohne Wert" last.
  await page.goto(`/projects/${projectId}?ansicht=liste`);
  const window = await openFilter(page);
  await choose(window.getByRole("combobox", { name: "Gruppieren nach" }), "Status");
  await closeFilter(page);
  await expect(page.getByRole("heading", { level: 3 })).toHaveText([
    /^Offen/,
    /^Zugesagt/,
    /^Ohne Wert/,
  ]);
  await check("Liste nach Feld gruppiert");
});

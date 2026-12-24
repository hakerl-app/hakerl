import type { Locator } from "@playwright/test";

/**
 * Chooses an entry of a select of the app, as a person does: opens it and clicks the row.
 * The entry is given by its value or by the words on its row.
 */
export async function choose(select: Locator, entry: string | RegExp): Promise<void> {
  await select.click();
  const list = select.page().getByRole("listbox");
  const row =
    typeof entry === "string"
      ? list
          .locator(`[role=option][data-value=${JSON.stringify(entry)}]`)
          .or(list.getByRole("option", { name: entry, exact: true }))
          .first()
      : list.getByRole("option", { name: entry }).first();
  await row.click();
}

import { expect, type Locator, type Page } from "@playwright/test";

/** Whether the page is as narrow as a phone: there the columns of the board are tabs (V35). */
export function isPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 768;
}

/** The tabs of the columns on a phone. */
function tabs(page: Page): Locator {
  return page.getByRole("toolbar", { name: "Spalten" }).getByRole("button");
}

/**
 * Expects the board on screen to have these columns, in this order. In a wide window every
 * column has its heading; on a phone the columns stand as tabs with their number of cards.
 */
export async function expectColumns(page: Page, names: readonly string[]): Promise<void> {
  if (isPhone(page)) {
    await expect(tabs(page)).toHaveText(
      names.map(
        (name) =>
          new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ?(Erledigt-Spalte ?)?\\d`),
      ),
    );
    return;
  }
  await expect(
    page
      .getByRole("group", { name: "Board" })
      .getByRole("region")
      .getByRole("heading", { level: 2 }),
  ).toHaveText([...names]);
}

/**
 * The sign of the done column (C11, V27): next to the name of the column, or on a phone in
 * its tab. Count 0 when the column is not the done column.
 */
export function doneSign(page: Page, column: string): Locator {
  if (isPhone(page)) {
    return tabs(page)
      .filter({ hasText: new RegExp(`^${column}`) })
      .getByText("Erledigt-Spalte");
  }
  return page
    .getByRole("group", { name: "Board" })
    .getByRole("region", { name: column, exact: true })
    .getByRole("img", { name: "Erledigt-Spalte" });
}

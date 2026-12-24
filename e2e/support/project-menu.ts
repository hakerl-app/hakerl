import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Opens the menu of the project in the header (U4): the button with the three dots. It is
 * named after the kind: "Menü des Projekts", "Menü der Liste" or "Menü von „Meine Aufgaben“".
 */
export async function openProjectMenu(
  page: Page,
  label: string | RegExp = "Menü des Projekts",
): Promise<Locator> {
  await page.getByRole("banner").getByRole("button", { name: label, exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * A menu moves its focus a moment after the key (a timer of zero milliseconds). A test that
 * looks or presses again within that moment sees the old place, and goes one entry too far;
 * no person is that fast. The pause ends after that timer.
 */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 40)));
}

/**
 * Walks an open menu with the arrow keys to the entry with this name and chooses it with
 * Enter, the way the keyboard does it.
 */
export async function walkTo(page: Page, menu: Locator, name: string): Promise<void> {
  const entry = menu.locator('[role^="menuitem"]').filter({ hasText: name });
  await expect(entry).toHaveCount(1);
  // While a change is on its way the entries of a menu wait, and the arrow keys pass them by.
  await expect(entry).not.toHaveAttribute("aria-disabled", "true");
  // The mouse goes out of the way: a menu that opens under a resting mouse gives the focus
  // to the entry below it a moment later, and the arrow keys would start from there.
  await page.mouse.move(0, 0);
  await settle(page);
  for (let step = 0; step < 40; step += 1) {
    if (await entry.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press("ArrowDown");
    await settle(page);
  }
  await expect(
    entry,
    // Says where the focus is instead, should the arrow keys not have reached the entry.
    await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? "nothing"),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
}

/** On a phone: brings a column of the board into sight with its tab (V35). */
export async function showColumn(page: Page, column: string): Promise<void> {
  const tab = page
    .getByRole("toolbar", { name: "Spalten" })
    .getByRole("button", { name: new RegExp(`^${column}\\b`) });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-current", "true");
}

/**
 * Opens the menu of a column of the board (V30): the three dots next to its name.
 */
export async function openColumnMenu(page: Page, column: string): Promise<Locator> {
  // On a phone the columns are tabs (V35); the menu belongs to the column of the chosen tab.
  if ((page.viewportSize()?.width ?? 1280) < 768) await showColumn(page, column);
  await page.getByRole("button", { name: `Menü der Spalte ${column}`, exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Goes from the page of a project to its settings, through the menu. */
export async function openProjectSettings(page: Page, label = "Menü des Projekts"): Promise<void> {
  const menu = await openProjectMenu(page, label);
  await menu.getByRole("menuitem", { name: "Einstellungen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Einstellungen" })).toBeVisible();
}

/** Whether the page is as narrow as a phone: there the header has one line for the title. */
function isPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 768;
}

/**
 * Switches between the board and the list of a project (V20). In a wide window that is the
 * segmented control in the header; on a phone a button in the row below the title (V68).
 */
export async function chooseView(
  page: Page,
  view: "Board" | "Liste" | "Tabelle" | "Kalender",
): Promise<void> {
  if (isPhone(page)) {
    await page.getByRole("button", { name: /^Ansicht: / }).click();
    const menu = page.getByRole("menu");
    await menu.getByRole("menuitemradio", { name: view, exact: true }).click();
    await expect(menu).toHaveCount(0);
    return;
  }
  // The choice goes through the address, so the part is checked a moment after the click.
  const part = page.getByRole("banner").getByRole("radio", { name: view, exact: true });
  await part.click();
  await expect(part).toBeChecked();
}

/** The name of the button "Filter": the word, or with the number of filters. */
const FILTER = /^Filter( \d aktiv)?$/;

/**
 * Opens the window with the filters (V31) and returns it: with the button "Filter" in the
 * header, or on a phone in the row below the title. There the window is a sheet over the
 * page; close it before asking the page behind for something by its role.
 */
export async function openFilter(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: FILTER }).click();
  const filters = page.getByRole("dialog", { name: "Aufgaben filtern" });
  await expect(filters).toBeVisible();
  return filters;
}

/** Closes the window with the filters with the X at its top right. */
export async function closeFilter(page: Page): Promise<void> {
  const filters = page.getByRole("dialog", { name: "Aufgaben filtern" });
  await filters.getByRole("button", { name: "Schließen" }).click();
  await expect(filters).toHaveCount(0);
}

/** Whether the button of the filter says how many filters are on, in words. */
export async function expectFilterCount(page: Page, count: number): Promise<void> {
  const name = `Filter ${String(count)} aktiv`;
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
}

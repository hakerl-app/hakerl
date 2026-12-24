import type { Locator, Page } from "@playwright/test";

/** The popup of a date field while it is open; there is one at most. */
const OPEN = '[role="dialog"]:has([role="grid"][data-month])';

/**
 * The open popup of a date field of the app. On a phone the popup is a sheet that covers the
 * page, also for assistive technology, so the field behind it is not asked while it is open.
 */
async function popupOf(field: Locator): Promise<Locator> {
  const popup = field.page().locator(OPEN);
  if (!(await popup.isVisible())) await field.click();
  await popup.waitFor();
  return popup;
}

/** Closes the popup of a date field if one is still open, e.g. after a day next to a time. */
export async function closeDate(page: Page): Promise<void> {
  const popup = page.locator(OPEN);
  if (await popup.isVisible()) {
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
  }
}

/**
 * Sets the day of a date field as a person does: opens it, pages to the month with the
 * keyboard and clicks the day ("YYYY-MM-DD").
 */
export async function setDate(field: Locator, day: string): Promise<void> {
  const popup = await popupOf(field);
  const shown = (await popup.getByRole("grid").getAttribute("data-month")) ?? "";
  const months =
    (Number(day.slice(0, 4)) - Number(shown.slice(0, 4))) * 12 +
    (Number(day.slice(5, 7)) - Number(shown.slice(5, 7)));
  const key = months < 0 ? "PageUp" : "PageDown";
  const keyboard = field.page().keyboard;
  // The keys go to the day the keyboard stands on.
  if (months !== 0) await popup.locator('[data-date][tabindex="0"]').focus();
  for (let year = 0; year < Math.trunc(Math.abs(months) / 12); year += 1) {
    await keyboard.press(`Shift+${key}`);
  }
  for (let month = 0; month < Math.abs(months) % 12; month += 1) {
    await keyboard.press(key);
  }
  await popup.locator(`[data-date="${day}"]`).click();
}

/** Sets the time of a date field that offers one; the day must be set already. */
export async function setTime(field: Locator, time: string): Promise<void> {
  const popup = await popupOf(field);
  const add = popup.getByRole("button", { name: "Uhrzeit hinzufügen" });
  if (await add.isVisible()) await add.click();
  const input = popup.getByLabel("Uhrzeit", { exact: true });
  await input.fill(time);
  await input.press("Enter");
}

/** Removes the date with "Entfernen". */
export async function clearDate(field: Locator): Promise<void> {
  const popup = await popupOf(field);
  await popup.getByRole("button", { name: "Entfernen", exact: true }).click();
}

import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Picks a sortable row or card up with the keyboard: focus on its handle, then space.
 *
 * dnd-kit starts to listen for the arrow keys a moment after the pick-up (a timer of zero
 * milliseconds, so that the space bar itself is not taken for a second command). A key that a
 * test sends within that moment is lost; no person is that fast. The pause below ends after
 * that timer, so the next key is always heard.
 */
export async function pickUp(page: Page, handle: Locator): Promise<void> {
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

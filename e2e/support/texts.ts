import type { Locator } from "@playwright/test";

/**
 * The texts of all elements of a locator, asked one by one. The Firefox of Playwright ends the
 * page with a crash when it hands over all at once (allTextContents, allInnerTexts) on some
 * pages; the elements themselves are fine.
 */
export async function textsOf(items: Locator): Promise<string[]> {
  const texts: string[] = [];
  const count = await items.count();
  for (let index = 0; index < count; index += 1) {
    texts.push((await items.nth(index).textContent()) ?? "");
  }
  return texts;
}

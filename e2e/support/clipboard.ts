import type { Page } from "@playwright/test";

/** Each browser knows its own names; a name it does not know breaks every later page. */
const PERMISSIONS: Readonly<Record<string, string[]>> = {
  chromium: ["clipboard-read", "clipboard-write"],
  webkit: ["clipboard-read"],
  firefox: [],
};

/** Lets the page use the clipboard. */
export async function allowClipboard(page: Page): Promise<void> {
  await page
    .context()
    .grantPermissions(PERMISSIONS[process.env["E2E_BROWSER"] ?? "chromium"] ?? []);
}

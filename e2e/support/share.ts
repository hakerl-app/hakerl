import type { Page } from "@playwright/test";

import { expect } from "./fixtures.js";

// Sharing into the installed app (H3): the service worker answers a POST to /share.

/** Lets the service worker take over the page, so that it answers the POST to /share. */
export async function underWorker(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

/** Posts a form to /share, as the share sheet of Android does. */
export async function share(page: Page, fields: Record<string, string>): Promise<void> {
  await page.evaluate((values) => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/share";
    form.enctype = "application/x-www-form-urlencoded";
    for (const [name, value] of Object.entries(values)) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
  }, fields);
  // Only the id stands in the address, never what was shared.
  await expect(page).toHaveURL(/\/share\?id=[0-9a-f-]{36}$/);
}

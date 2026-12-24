import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The calendar subscription (F4) in the browser: Einstellungen → Arbeitsweise → Kalender-Abo.
// An address is made and shown once; a calendar without a cookie fetches the user's tasks
// from it; a new address ends the old one, deleting ends both. On desktop and phone, light and
// dark: nothing beyond the edge, targets of 44 px and contrast (axe); light on desktop also the
// looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a calendar subscription is made, fetched, renewed and deleted (F4, ${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    // A task of this account with a due date, in its inbox.
    const title = `Termin im Kalender ${testInfo.project.name} ${scheme}`;
    const inbox = (await (await account.api.get("/api/inbox")).json()) as { id: string };
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(
      (
        await account.api.post(`/api/projects/${inbox.id}/tasks`, {
          data: { title, due: { date: tomorrow, time: null } },
        })
      ).status(),
    ).toBe(201);

    // A calendar app: no cookie, only the address.
    const calendar = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      storageState: { cookies: [], origins: [] },
    });

    await page.goto("/settings/work");
    const section = page.getByRole("region", { name: "Kalender-Abo" });
    // Start without a subscription, also when an earlier run of this worker left one.
    const leftover = section.getByRole("button", { name: "Abo löschen" });
    if (await leftover.isVisible()) {
      await leftover.click();
      await section.getByRole("button", { name: "Wirklich löschen" }).click();
    }
    await expect(section.getByRole("button", { name: "Adresse erzeugen" })).toBeVisible();
    await check("Kalender-Abo ohne Adresse");

    await section.getByRole("button", { name: "Adresse erzeugen" }).click();
    const shown = section.getByRole("region", { name: "Deine Adresse für den Kalender" });
    await expect(shown.getByRole("heading")).toBeFocused();
    const address = (await shown.locator("code").textContent()) ?? "";
    expect(address).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    await check("Adresse des Kalender-Abos einmal sichtbar");
    const path = new URL(address).pathname;
    const feed = await calendar.get(path);
    expect(feed.status()).toBe(200);
    expect(feed.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
    const text = (await feed.text()).replaceAll("\r\n ", "");
    expect(text).toContain("BEGIN:VCALENDAR");
    expect(text).toContain(`SUMMARY:${title}`);

    await shown.getByRole("button", { name: "Fertig" }).click();
    await expect(page.getByText(address)).toHaveCount(0);
    await page.reload();
    await expect(section.getByText(/Zuletzt abgerufen:/)).toBeVisible();
    await check("Kalender-Abo mit Adresse");

    // A new address ends the old one.
    await section.getByRole("button", { name: "Neue Adresse erzeugen" }).click();
    await section.getByRole("button", { name: "Wirklich neu erzeugen" }).click();
    const renewed = (await shown.locator("code").textContent()) ?? "";
    expect(renewed).not.toBe(address);
    expect((await calendar.get(path)).status()).toBe(404);
    const newPath = new URL(renewed).pathname;
    expect((await calendar.get(newPath)).status()).toBe(200);
    await shown.getByRole("button", { name: "Fertig" }).click();

    await section.getByRole("button", { name: "Abo löschen" }).click();
    await section.getByRole("button", { name: "Wirklich löschen" }).click();
    await expect(section.getByRole("button", { name: "Adresse erzeugen" })).toBeFocused();
    expect((await calendar.get(newPath)).status()).toBe(404);
    await calendar.dispose();

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The information about the own data (I6) in the browser: Einstellungen → Sicherheit →
// "Auskunft über meine Daten". The button downloads one JSON file with the account and its
// data. On desktop and phone, light and dark: nothing beyond the edge, targets of 44 px and
// contrast (axe); light on desktop also the looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

interface Information {
  format: string;
  account: { email: string; name: string };
  tasks: { title?: string; withheld?: true }[];
  sessions: unknown[];
}

for (const scheme of ["light", "dark"] as const) {
  test(`the information about the own data is downloaded (I6, ${scheme})`, async ({
    page,
    account,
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
    const title = `Für die Auskunft ${testInfo.project.name} ${scheme}`;
    const inbox = (await (await account.api.get("/api/inbox")).json()) as { id: string };
    expect(
      (await account.api.post(`/api/projects/${inbox.id}/tasks`, { data: { title } })).status(),
    ).toBe(201);

    await page.goto("/settings/security");
    const section = page.getByRole("region", { name: "Auskunft über meine Daten" });
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByRole("link", { name: "Auskunft herunterladen" })).toBeVisible();
    await check("Sicherheit mit Auskunft");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      section.getByRole("link", { name: "Auskunft herunterladen" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^hakerl-auskunft-\d{4}-\d{2}-\d{2}\.json$/);
    const path = await download.path();
    const data = JSON.parse(await readFile(path, "utf8")) as Information;
    expect(data.format).toBe("hakerl-data-export-1");
    expect(data.account).toMatchObject({ email: account.email, name: account.name });
    expect(data.tasks.map((task) => task.title)).toContain(title);
    expect(data.sessions.length).toBeGreaterThan(0);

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

import { randomUUID } from "node:crypto";

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { openProjectMenu } from "../support/project-menu.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Printing (B9, plan step 13): "Drucken" in the menu of a project opens the
// print view, which brings up the print dialog once. Printed, the bar is gone, the sheet is
// light also in the dark mode, every row is there, and a PDF can be made. Desktop and phone,
// light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a project is printed from its own view (B9, ${scheme})`, async ({
    page,
    account,
    browserName,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    // A stand-in for the print dialog: it counts.
    await page.addInitScript(() => {
      (window as unknown as { printed: number }).printed = 0;
      window.print = () => {
        (window as unknown as { printed: number }).printed += 1;
      };
    });
    const printed = () => page.evaluate(() => (window as unknown as { printed: number }).printed);
    const all: Inventory[] = [];

    const name = `Druck ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const { id } = (await (
      await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    const titles = Array.from({ length: 12 }, (_, n) => `Aufgabe ${String(n + 1)} ${name}`);
    for (const title of titles) {
      await account.api.post(`/api/projects/${id}/tasks`, { data: { title, priority: "HIGH" } });
    }

    await page.goto(`/projects/${id}`);
    const menu = await openProjectMenu(page);
    await menu.getByRole("menuitem", { name: "Drucken" }).click();
    await expect(page).toHaveURL(new RegExp(`/print/projects/${id}`));
    const heading = page.locator("header h1");
    await expect(heading).toHaveText(name);
    await expect(page.getByText(titles[11] ?? "")).toBeVisible();
    await expect.poll(printed).toBe(1);

    // On the screen: the bar with "Zurück", "Drucken" and the hint.
    await settle(page);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    if (measure) all.push(await collect(page, "Druckansicht"));
    // A reload does not print again.
    await page.reload();
    await expect(heading).toHaveText(name);
    await expect(page.getByText(titles[0] ?? "")).toBeVisible();
    expect(await printed()).toBe(0);

    // Printed: no bar, a light sheet also in the dark, every row there.
    await page.emulateMedia({ media: "print", colorScheme: scheme });
    await expect(page.getByRole("button", { name: "Drucken" })).toBeHidden();
    const background = await page.evaluate(
      () =>
        getComputedStyle(
          document.querySelector("main")?.parentElement?.parentElement ?? document.body,
        ).backgroundColor,
    );
    expect(background).toBe("rgb(255, 255, 255)");
    for (const title of titles) await expect(page.getByText(title)).toBeVisible();
    // Only Chromium prints into a file.
    if (!phone && browserName === "chromium") {
      const pdf = await page.pdf({ format: "A4" });
      expect(pdf.length).toBeGreaterThan(1000);
    }
    await page.emulateMedia({ media: "screen", colorScheme: scheme });

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/planned");
      await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await settle(page);
      all.push(await collect(page, "Neue Aufgabe ohne Titel"));
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

test("the print view needs a session, and a project of somebody else is not found (B9)", async ({
  page,
  account,
  browser,
  baseURL,
}) => {
  const stranger = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  const signedOut = await stranger.newPage();
  await signedOut.goto("/print/views/planned");
  await expect(signedOut).toHaveURL(/\/login/);
  await stranger.close();

  // A project nobody may see: the same answer as for one that does not exist.
  const id = randomUUID();
  expect((await account.api.get(`/api/projects/${id}`)).status()).toBe(404);
  await page.goto(`/print/projects/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Seite nicht gefunden" })).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
  test(`board and table print whole, and Ctrl+P leaves the shell out (B9, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    await page.emulateMedia({ colorScheme: scheme });
    const name = `Blatt ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const { id } = (await (
      await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    const { columns } = (await (await account.api.get(`/api/projects/${id}/board`)).json()) as {
      columns: { id: string; name: string }[];
    };
    const working = columns.find((column) => column.name === "In Arbeit")?.id ?? "";
    await account.api.patch(`/api/columns/${working}`, { data: { limit: 2 } });
    const titles = Array.from({ length: 9 }, (_, n) => `Karte ${String(n + 1)} ${name}`);
    for (const [index, title] of titles.entries()) {
      await account.api.post(`/api/projects/${id}/tasks`, {
        data: { title, ...(index % 3 === 0 ? { columnId: working } : {}) },
      });
    }

    for (const look of ["board", "tabelle"] as const) {
      await page.goto(`/print/projects/${id}?ansicht=${look}`);
      await expect(page.locator("header h1")).toHaveText(name);
      await page.emulateMedia({ media: "print", colorScheme: scheme });
      for (const title of titles)
        await expect(page.getByText(title, { exact: true })).toBeVisible();
      expect(await pageOverflow(page), look).toBeLessThanOrEqual(0);
      if (look === "board") {
        await expect(page.getByRole("heading", { level: 2, name: /^In Arbeit/ })).toContainText(
          "höchstens 2",
        );
      } else {
        await expect(page.getByRole("table")).toBeVisible();
      }
      await page.emulateMedia({ media: "screen", colorScheme: scheme });
    }

    // Ctrl+P on the list of the project: no sidebar, no bar at the bottom, the whole list.
    await page.goto(`/projects/${id}?ansicht=liste`);
    await expect(page.getByText(titles[0] ?? "", { exact: true })).toBeVisible();
    await page.emulateMedia({ media: "print", colorScheme: scheme });
    await expect(page.getByRole("navigation", { name: "Hauptmenü" })).toBeHidden();
    if (phone) await expect(page.getByRole("navigation", { name: "Schnellzugriff" })).toBeHidden();
    for (const title of titles) await expect(page.getByText(title, { exact: true })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  });
}

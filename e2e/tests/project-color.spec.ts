import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The colour of a project (C15, plan step 7): chosen in the settings of the
// project; the sidebar, "Projekte und Listen", the cards of the board and a row of "Mein Tag"
// show it, always next to the name. Desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the colour of a project is chosen and shown everywhere next to its name (C15, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string, inventory = true) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure && inventory) all.push(await collect(page, where));
    };

    const name = `Farbe ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const { id } = (await (
      await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    const made = (await (
      await account.api.post(`/api/projects/${id}/tasks`, { data: { title: `Router ${name}` } })
    ).json()) as { id: string };
    await account.api.post("/api/my-day", { data: { taskId: made.id } });

    // The settings of the project: "Farbe" with "Keine" and four colours, each with its dot.
    await page.goto(`/projects/${id}/settings`);
    const select = page.getByLabel("Farbe", { exact: true });
    await expect(select).toHaveText("Keine");
    await select.click();
    await expect(page.getByRole("listbox").getByRole("option")).toHaveText([
      "Keine",
      "Blau",
      "Grün",
      "Bernstein",
      "Violett",
    ]);
    await check("Farbauswahl offen");
    await page.keyboard.press("Escape");
    await choose(select, "Violett");
    await expect(select).toHaveText("Violett");
    await expect(select.locator("[data-color-dot]")).toHaveAttribute("data-color-dot", "violett");
    await expect
      .poll(async () => {
        const stored = (await (await account.api.get(`/api/projects/${id}`)).json()) as {
          color: string | null;
        };
        return stored.color;
      })
      .toBe("violett");

    // The board: every card has a stripe in the colour, at its left edge.
    await page.goto(`/projects/${id}`);
    const card = page.getByRole("article", { name: `Router ${name}` });
    await expect(card).toBeVisible();
    const stripe = page.locator(`[data-task-row="${made.id}"] [data-card-stripe]`);
    await expect(stripe).toHaveAttribute("data-card-stripe", "violett");
    const box = await stripe.boundingBox();
    expect(box?.width).toBe(4);
    const violet = await stripe.evaluate((element) => getComputedStyle(element).backgroundColor);
    await check("Karte mit Projektfarbe");

    // The sidebar: the sign of the project in the colour, next to its name.
    if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
    const link = page
      .getByRole("navigation", { name: "Hauptmenü" })
      .getByRole("link", { name, exact: true });
    await expect(link.locator("svg").first()).toHaveCSS("color", violet);
    if (phone) await page.keyboard.press("Escape");

    // "Projekte und Listen": the same sign.
    await page.goto("/projects");
    const row = page.getByRole("main").getByRole("link", { name: new RegExp(name) });
    await expect(row.locator("svg").first()).toHaveCSS("color", violet);
    await check("Projekte und Listen mit Projektfarbe");

    // "Mein Tag": a dot in the colour before the name of the project.
    await page.goto("/my-day");
    const line = page.locator(`[data-task-row="${made.id}"]`);
    await expect(line.getByText(name, { exact: true })).toBeVisible();
    await expect(line.locator("[data-project-dot]")).toHaveCSS("background-color", violet);
    await check("Mein Tag mit Projektfarbe");

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/planned");
      await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

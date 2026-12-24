import type { Locator, Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The Eisenhower matrix (B10, plan step 11): a task goes from "Später" to
// "Sofort tun" with "Einordnen in"; star and priority change for the task, and "Rückgängig"
// puts them back. Desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a task is placed in another field of the matrix and back (B10, ${scheme})`, async ({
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

    const title = `Matrix ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const { id: projectId } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Projekt ${title}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, {
        data: { title, priority: "LOW" },
      })
    ).json()) as { id: string };
    const stored = async () =>
      (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
        starred: boolean;
        priority: string;
      };

    await page.goto("/matrix");
    await expect(
      page.getByText("Wichtig heißt: mit Stern. Dringend heißt: Priorität Hoch."),
    ).toBeVisible();
    const field = (name: string) =>
      page.getByRole("main").getByRole("region", { name: new RegExp(`^${name}`) });
    await expect(field("Später").getByText(title, { exact: true })).toBeVisible();
    await check("Matrix");

    if (phone) {
      await field("Später")
        .getByRole("button", { name: `Menü der Aufgabe: ${title}` })
        .click();
      await page.getByRole("menuitem", { name: "In „Sofort tun“ einordnen" }).click();
      // After a choice in the menu of a row the app swallows the click of the next 400 ms (the
      // ghost click of a finger, swallow-click.ts); no person is that fast.
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 450)));
    } else {
      await field("Später")
        .getByRole("button", { name: `Einordnen: ${title}` })
        .click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitemradio", { name: "Später" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await check("Menü Einordnen in");
      await menu.getByRole("menuitemradio", { name: "Sofort tun" }).click();
    }
    await expect(field("Sofort tun").getByText(title, { exact: true })).toBeVisible();
    await expect.poll(stored).toMatchObject({ starred: true, priority: "HIGH" });
    const notice = page
      .locator("[data-undo]")
      .filter({ hasText: `„${title}“ in „Sofort tun“: Stern gesetzt, Priorität Hoch.` });
    await notice.getByRole("button", { name: "Rückgängig" }).click();
    await expect.poll(stored).toMatchObject({ starred: false, priority: "LOW" });
    await expect(field("Später").getByText(title, { exact: true })).toBeVisible();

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

/** Drags with the mouse, or with a long press of a finger on a phone (dnd-kit TouchSensor). */
async function dragTo(page: Page, from: Locator, to: Locator, finger: boolean): Promise<void> {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error("Not on the page");
  const a = { x: start.x + 24, y: start.y + start.height / 2 };
  const b = { x: end.x + end.width / 2, y: end.y + Math.min(end.height / 2, 24) };
  if (!finger) {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + 8, a.y + 4, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 15 });
    // A hand rests for a moment before it lets go; the page needs a frame to see the field.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", point?: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: point ? [{ x: point.x, y: point.y }] : [],
    });
  await touch("touchStart", a);
  // The long press: 220 ms before a drag starts, so that a swipe scrolls.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 350)));
  for (let step = 1; step <= 15; step += 1) {
    await touch("touchMove", {
      x: a.x + ((b.x - a.x) * step) / 15,
      y: a.y + ((b.y - a.y) * step) / 15,
    });
  }
  await touch("touchEnd");
  await cdp.detach();
}

for (const scheme of ["light", "dark"] as const) {
  test(`a row is dragged into another field and another window sees it (B10, ${scheme})`, async ({
    page,
    account,
    browser,
    baseURL,
    browserName,
  }, testInfo) => {
    test.skip(
      testInfo.project.name === "phone" && browserName !== "chromium",
      "The finger is played through the protocol of Chromium.",
    );
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    await page.emulateMedia({ colorScheme: scheme });
    const title = `Ziehen ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const directory = (await (await account.api.get("/api/directory/users")).json()) as {
      id: string;
      name: string;
    }[];
    const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
    const { id: projectId } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Projekt ${title}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    await account.api.put(`/api/projects/${projectId}/shares`, {
      data: { users: [{ userId: maxId, role: "EDIT" }] },
    });
    // "Sofort tun" stands at the top: the row and the field below it are both in sight.
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, {
        data: { title, starred: true, priority: "HIGH" },
      })
    ).json()) as { id: string };

    // Max looks at the board of the project in a browser of his own.
    const max = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      storageState: { cookies: [], origins: [] },
    });
    expect(
      (await max.request.post("/api/auth/login", { data: MEMBER, headers: CSRF })).status(),
    ).toBe(200);
    const other = await max.newPage();
    await other.goto(`/projects/${projectId}`);
    const card = other.getByRole("group", { name: "Board" }).getByRole("article", { name: title });
    await expect(card).toContainText("Hoch");

    await page.goto("/matrix");
    const field = (name: string) =>
      page.getByRole("main").getByRole("region", { name: new RegExp(`^${name}`) });
    const row = page.locator(`[data-task-row="${taskId}"]`);
    await expect(field("Sofort tun").locator(`[data-task-row="${taskId}"]`)).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    await dragTo(page, row, field("Planen").getByRole("heading", { name: "Planen" }), phone);

    await expect(field("Planen").locator(`[data-task-row="${taskId}"]`)).toBeVisible();
    await expect
      .poll(async () => (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as object)
      .toMatchObject({ starred: true, priority: "MEDIUM" });
    await expect(
      page.locator("[data-undo]").filter({ hasText: `„${title}“ in „Planen“: Priorität Mittel.` }),
    ).toBeVisible();
    // The other window follows without being loaded again.
    await expect(card).toContainText("Mittel");
    await expectNoAccessibilityViolations(page);
    await max.close();
  });
}

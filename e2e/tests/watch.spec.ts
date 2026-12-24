import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Watching a task (D7, plan step 3): the account may only read Max's project,
// watches a task there with the eye in the top line, and is told when Max comments. On desktop
// and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a reader watches a task and is told of a comment (D7, ${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const measure = testInfo.project.name === "desktop" && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    const tag = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    const title = `Router ${tag}`;

    // Max's project, which the account may only read.
    const me = (await (await account.api.get("/api/auth/me")).json()) as { id: string };
    const max = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
    });
    expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
    const { id: projectId } = (await (
      await max.post("/api/projects", {
        data: { name: `Beobachten ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    expect(
      (
        await max.put(`/api/projects/${projectId}/shares`, {
          data: { users: [{ userId: me.id, role: "READ" }] },
        })
      ).status(),
    ).toBe(200);
    const { id: taskId } = (await (
      await max.post(`/api/projects/${projectId}/tasks`, { data: { title } })
    ).json()) as { id: string };

    await page.goto(`/tasks/${taskId}`);
    const eye = page.getByRole("button", { name: `Beobachten: ${title}` });
    await expect(eye).toHaveAttribute("aria-pressed", "false");
    await check("Aufgabe, nicht beobachtet");
    await eye.click();
    const watching = page.getByRole("button", { name: `Nicht mehr beobachten: ${title}` });
    await expect(watching).toHaveAttribute("aria-pressed", "true");
    await expect(watching).toBeFocused();
    await expect(page.getByText("Du beobachtest die Aufgabe.")).toBeVisible();
    await expect(page.locator("[data-watchers]")).toHaveText(/^Beobachtet von /);
    await check("Aufgabe, beobachtet");

    // Max comments: the account, which is neither creator nor responsible, is told.
    expect(
      (
        await max.post(`/api/tasks/${taskId}/comments`, { data: { body: "Termin steht." } })
      ).status(),
    ).toBe(201);
    await expect
      .poll(async () => {
        const list = (await (await account.api.get("/api/notifications")).json()) as {
          type: string;
          title: string;
        }[];
        return list.some((entry) => entry.type === "COMMENT" && entry.title === title);
      })
      .toBe(true);
    await max.dispose();

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/my-day");
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

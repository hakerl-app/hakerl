import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { unfoldDetails } from "../support/task.js";

// A task in further projects (A17, plan step 15): the account puts a task of
// its own into a second project in the task view; Max puts a task of his into a project the
// account may read, and the account sees it there without ever seeing Max's first project.
// On desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a task stands in further projects (A17, ${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.setTimeout(150_000);
    await page.emulateMedia({ colorScheme: scheme });
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
    };
    const tag = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    const project = async (name: string) =>
      (
        (await (
          await account.api.post("/api/projects", {
            data: { name: `${name} ${tag}`, visibility: "PRIVATE" },
          })
        ).json()) as { id: string }
      ).id;

    // The account's own task goes into a second project of its own.
    const first = await project("Planung");
    const second = await project("Vertrieb");
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${first}/tasks`, { data: { title: "Angebot" } })
    ).json()) as { id: string };
    await page.goto(`/tasks/${taskId}`);
    await unfoldDetails(page);
    await page.getByRole("button", { name: "Weiteres Projekt hinzufügen" }).click();
    const popup = page.getByRole("dialog", { name: "Auch in" });
    await choose(popup.getByRole("combobox", { name: "Projekt" }), `Vertrieb ${tag}`);
    await expect(popup.getByRole("combobox", { name: "Spalte" })).toBeVisible();
    await check("Auch in, Projekt gewählt");
    await popup.getByRole("button", { name: "Hinzufügen" }).click();
    await expect(popup).toBeHidden();
    await expect(page.getByRole("button", { name: /^Auch in/ })).toContainText(`Vertrieb ${tag}`);
    await check("Aufgabe mit weiterem Projekt");
    await page.goto(`/projects/${first}`);
    await expect(page.locator("[data-also-in]")).toContainText("1");
    await expect(page.getByText("Auch in einem weiteren Projekt")).toBeAttached();
    await page.goto(`/projects/${second}`);
    await expect(page.getByRole("link", { name: /Angebot/ })).toBeVisible();
    await check("Board des weiteren Projekts");

    // Max's task stands in a project the account reads; Max's first project stays unknown.
    const me = (await (await account.api.get("/api/auth/me")).json()) as { id: string };
    const max = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      extraHTTPHeaders: CSRF,
    });
    expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
    const maxProject = async (name: string) =>
      (
        (await (
          await max.post("/api/projects", {
            data: { name: `${name} ${tag}`, visibility: "PRIVATE" },
          })
        ).json()) as { id: string }
      ).id;
    const secret = await maxProject("Geheim");
    const shared = await maxProject("Gemeinsam");
    expect(
      (
        await max.put(`/api/projects/${shared}/shares`, {
          data: { users: [{ userId: me.id, role: "READ" }] },
        })
      ).status(),
    ).toBe(200);
    const { id: maxTask } = (await (
      await max.post(`/api/projects/${secret}/tasks`, { data: { title: "Zugang prüfen" } })
    ).json()) as { id: string };
    expect(
      (await max.post(`/api/tasks/${maxTask}/projects`, { data: { projectId: shared } })).status(),
    ).toBe(201);
    await max.dispose();

    await page.goto(`/projects/${shared}`);
    await page.getByRole("link", { name: /Zugang prüfen/ }).click();
    await expect(page.locator("[data-task-place]")).toContainText(`Gemeinsam ${tag}`);
    await expect(page.locator("body")).not.toContainText(`Geheim ${tag}`);
    await check("Aufgabe nur über ein weiteres Projekt");
  });
}

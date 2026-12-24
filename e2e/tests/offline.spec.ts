import type { Page } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// H2: working without a connection. The whole way in the browser: switch it on, lose the
// connection, open the app anew, add and tick tasks, get the connection back.

const OFFLINE_FIREFOX =
  "Playwright cannot take the connection away from a service worker in Firefox";

/** "Offline-Nutzung" on, with everything kept that the start keeps. */
async function switchOn(page: Page): Promise<void> {
  await page.goto("/settings/work");
  const toggle = page.getByRole("switch", { name: "Offline-Nutzung" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true", { timeout: 20_000 });
  await expect(page.getByText("Hakerl richtet dieses Gerät ein")).toHaveCount(0, {
    timeout: 20_000,
  });
  // Every page after this one is loaded through the service worker.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
}

const bar = (page: Page) => page.locator("[data-offline-bar]");

test("the app opens without a connection, takes tasks and sends them later (H2)", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName === "firefox", OFFLINE_FIREFOX);
  const title = `Kabel holen ${Date.now()}`;
  await switchOn(page);
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  await expect(bar(page)).toBeEmpty();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  await expect(bar(page)).toContainText(/Ohne Verbindung\. Stand von \d\d:\d\d\./);

  const line = page.getByRole("textbox", { name: "Neue Aufgabe" });
  await line.fill(title);
  await line.press("Enter");
  const row = page.locator("[data-task-row]", { hasText: title });
  await expect(row.getByText("Noch nicht gesendet")).toBeVisible();
  await expect(bar(page)).toContainText("1 Eintrag noch nicht gesendet");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  await bar(page).getByRole("button", { name: "Ansehen" }).click();
  const outbox = page.getByRole("dialog", { name: "Ausgang" });
  await expect(outbox).toContainText(title);
  await expect(outbox).toContainText("Neue Aufgabe in „Meine Aufgaben“");
  await expectNoAccessibilityViolations(page);
  await page.keyboard.press("Escape");

  // Still there after opening the app once more.
  await page.reload();
  await expect(row).toContainText("Noch nicht gesendet");

  await context.setOffline(false);
  await expect(bar(page)).toBeEmpty({ timeout: 30_000 });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("Noch nicht gesendet");
  // Made once, on the server: a page without anything kept shows it too.
  const found = await page.evaluate(async (wanted) => {
    const inbox = (await (await fetch("/api/inbox")).json()) as { id: string };
    const board = (await (await fetch(`/api/projects/${inbox.id}/board`)).json()) as {
      tasks: { title: string }[];
    };
    return board.tasks.filter((task) => task.title === wanted).length;
  }, title);
  expect(found).toBe(1);

  // Ticked without a connection, and sent when it is back.
  await context.setOffline(true);
  await row.getByRole("checkbox").click();
  await expect(bar(page)).toContainText("1 Eintrag noch nicht gesendet");
  await context.setOffline(false);
  await expect(bar(page)).toBeEmpty({ timeout: 30_000 });

  // Switched off, nothing stays on the device.
  await page.goto("/settings/work");
  await page.getByRole("switch", { name: "Offline-Nutzung" }).click();
  await expect(page.getByRole("switch", { name: "Offline-Nutzung" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  expect(await page.evaluate(() => caches.has("hakerl-app"))).toBe(false);
  const kept = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("hakerl-offline", 1);
        open.onerror = () => {
          reject(new Error("no database"));
        };
        open.onsuccess = () => {
          const count = open.result.transaction("answers").objectStore("answers").count();
          count.onsuccess = () => {
            resolve(count.result);
          };
        };
      }),
  );
  expect(kept).toBe(0);
});

test("what only the server can do says so (H2)", async ({ page, context, browserName }) => {
  test.skip(browserName === "firefox", OFFLINE_FIREFOX);
  await switchOn(page);
  await page.goto("/my-day");
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  await context.setOffline(true);
  await page.goto("/reports/workload");
  await expect(page.getByText("Das geht nur mit Verbindung.").first()).toBeVisible();
  await context.setOffline(false);
});

import type { APIRequestContext, Browser, Page } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { freshAccount } from "../support/fresh-account.js";

// B11: "„Meine Aufgaben“ aufräumen" sorts the inbox one task after the other. Each test has an account
// of its own: the flow goes through every open task of the inbox.

interface Board {
  tasks: { id: string; title: string; dueDate: string | null; priority: string }[];
}

/** A new account whose inbox holds exactly these tasks. */
async function inboxWith(browser: Browser, baseURL: string, titles: string[]) {
  const account = await freshAccount(browser, baseURL);
  for (const title of titles) {
    await account.api.post(`/api/projects/${account.inboxId}/tasks`, { data: { title } });
  }
  return account;
}

async function inboxTasks(api: APIRequestContext, inboxId: string) {
  return ((await (await api.get(`/api/projects/${inboxId}/board`)).json()) as Board).tasks;
}

const layer = (page: Page) => page.getByRole("dialog", { name: "„Meine Aufgaben“ aufräumen" });
const card = (page: Page) => layer(page).getByRole("article");

test("the inbox is sorted with the keys; Ctrl+Z puts the card back (B11)", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "keys on the desktop; the phone swipes below");
  const baseURL = testInfo.project.use.baseURL ?? "";
  const { context, api, inboxId, page } = await inboxWith(browser, baseURL, [
    "Router tauschen",
    "Angebot schreiben",
    "Zugang anlegen",
  ]);
  await page.goto("/inbox");
  await page.getByRole("button", { name: "Aufräumen" }).click();
  await expect(layer(page)).toBeVisible();
  await expect(layer(page)).toContainText("Noch 3 Aufgaben");
  await expect(card(page)).toHaveAccessibleName("Aufgabe Router tauschen");
  await expect(card(page)).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // ← into the trash; "Rückgängig" with Ctrl+Z brings it back, on the server and on screen.
  await page.keyboard.press("ArrowLeft");
  await expect(card(page)).toHaveAccessibleName("Aufgabe Angebot schreiben");
  await expect(page.getByText("„Router tauschen“ liegt im Papierkorb.")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(card(page)).toHaveAccessibleName("Aufgabe Router tauschen");
  await expect
    .poll(async () => (await inboxTasks(api, inboxId)).map((task) => task.title))
    .toContain("Router tauschen");

  // → into "Mein Tag", ↓ tomorrow, ↑ "Hoch" and the card stays, then ← the last one.
  await page.keyboard.press("ArrowRight");
  await expect(card(page)).toHaveAccessibleName("Aufgabe Angebot schreiben");
  await page.keyboard.press("ArrowDown");
  await expect(card(page)).toHaveAccessibleName("Aufgabe Zugang anlegen");
  await page.keyboard.press("ArrowUp");
  await expect(card(page)).toContainText("Hoch");
  await page.keyboard.press("ArrowLeft");
  await expect(layer(page).getByRole("heading", { name: "3 Aufgaben eingeordnet" })).toBeVisible();

  // The server follows the screen.
  await expect
    .poll(async () => {
      const myDay = (await (await api.get("/api/my-day")).json()) as {
        tasks: { title: string }[];
      };
      return myDay.tasks.map((task) => task.title);
    })
    .toEqual(["Router tauschen"]);
  await expect
    .poll(async () => (await inboxTasks(api, inboxId)).map((task) => task.title).sort())
    .toEqual(["Angebot schreiben", "Router tauschen"]);
  const left = await inboxTasks(api, inboxId);
  expect(left.find((task) => task.title === "Angebot schreiben")?.dueDate).not.toBeNull();

  // "Schließen" ends the flow; the focus is back on the button.
  await layer(page).getByRole("button", { name: "Schließen" }).last().click();
  await expect(layer(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Aufräumen" })).toBeFocused();
  await context.close();
});

test("on a phone the inbox is sorted by swiping and with the buttons (B11)", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "swiping is for the phone");
  const baseURL = testInfo.project.use.baseURL ?? "";
  const { context, api, inboxId, page } = await inboxWith(browser, baseURL, [
    "Router tauschen",
    "Angebot schreiben",
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inbox");
  await page.getByRole("button", { name: "Aufräumen" }).click();
  await expect(card(page)).toHaveAccessibleName("Aufgabe Router tauschen");
  expect(await tooSmallTargets(page)).toEqual([]);

  // A swipe to the left: into the trash.
  const box = await card(page).boundingBox();
  if (!box) throw new Error("no card");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y, { steps: 4 });
  await page.mouse.move(x - 140, y, { steps: 4 });
  await expect(card(page)).toContainText("Papierkorb");
  await page.mouse.up();
  await expect(card(page)).toHaveAccessibleName("Aufgabe Angebot schreiben");

  // The button "Mein Tag" does the same as a swipe to the right.
  await layer(page).getByRole("button", { name: "Mein Tag" }).click();
  await expect(layer(page).getByRole("heading", { name: "2 Aufgaben eingeordnet" })).toBeVisible();
  await expect
    .poll(async () => (await inboxTasks(api, inboxId)).map((task) => task.title))
    .toEqual(["Angebot schreiben"]);
  await context.close();
});

import { readFile } from "node:fs/promises";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";

// "Auswertung" (phase 20): time (A19), customers (C17) and workload (C18), each reached from
// the sidebar, on desktop and phone.

const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(new Date());

test("time, customers and workload are read, exported and handed on (A19, C17, C18)", async ({
  page,
  account,
  playwright,
  baseURL,
}, testInfo) => {
  const tag = `${testInfo.project.name} ${String(Date.now())}`;
  const phone = testInfo.project.name === "phone";
  const customer = `Bergbahn ${tag}`;
  const admin = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
  });
  await admin.post("/api/auth/login", { data: ADMIN });
  const code = `B${String(Date.now()).slice(-8)}`;
  const created = await admin.post("/api/customers", { data: { name: customer, code } });
  expect(created.status()).toBe(201);
  const { id: customerId } = (await created.json()) as { id: string };
  await admin.dispose();

  const me = (await (await account.api.get("/api/auth/me")).json()) as { id: string };
  const project = (await (
    await account.api.post("/api/projects", {
      data: { name: `Talstation ${tag}`, visibility: "PRIVATE", customerId },
    })
  ).json()) as { id: string };
  const title = `Router einrichten ${tag}`;
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, { data: { title } })
  ).json()) as { id: string };
  expect(
    (
      await account.api.patch(`/api/tasks/${task.id}`, {
        data: {
          due: { date: today() },
          estimateMinutes: 41 * 60,
          assigneeIds: [me.id],
        },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await account.api.post(`/api/tasks/${task.id}/time`, {
        data: { minutes: 45, day: today(), note: "Vor Ort" },
      })
    ).status(),
  ).toBe(201);

  const judge = async (where: string) => {
    await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
    await page.mouse.move(0, 0);
    await atRest(page);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page), where).toEqual([]);
    expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
  };

  // Time (A19): the running month by customer, narrowed to this one.
  await page.goto("/my-day");
  if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  await page.getByRole("link", { name: "Auswertung" }).click();
  await expect(page).toHaveURL(/\/reports\/time$/);
  await choose(page.getByRole("combobox", { name: "Kunde", exact: true }), customer);
  await expect(page).toHaveURL(new RegExp(`kunde=${customerId}`));
  await expect(page.getByRole("heading", { name: "Insgesamt 45 min" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Zusammenfassen nach" }), "Projekt");
  await expect(
    page
      .locator("#main")
      .getByRole("listitem")
      .filter({ hasText: `Talstation ${tag}` }),
  ).toContainText("100");
  await judge("Zeit");
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Als Tabelle herunterladen (CSV)" }).click(),
  ]);
  const csv = await readFile(await file.path(), "utf8");
  expect(csv).toContain(title);
  expect(csv).toContain("0,75");
  expect(csv.trim().split("\n")).toHaveLength(2);

  // Customers (C17): from the list to the page of one, and on into its time.
  await page.getByRole("link", { name: "Kunden", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(customer) }).click();
  await expect(page.locator("header h1")).toHaveText(customer);
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await judge("Kunde");
  await page.getByRole("link", { name: /Dieser Monat/ }).click();
  await expect(page.getByRole("heading", { name: "Insgesamt 45 min" })).toBeVisible();

  // Workload (C18): more than 40 hours this week is said in words; the cell opens the task.
  await page.getByRole("link", { name: "Auslastung", exact: true }).click();
  const cell = page.getByRole("button", { name: new RegExp(`^${account.name}, Diese Woche:`) });
  const mine = cell.filter({ hasText: "viel" });
  await mine.first().click();
  const heading = page.getByRole("heading", { name: `${account.name}, Diese Woche` });
  await expect(heading).toBeFocused();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await judge("Auslastung");
  // The address keeps the cell.
  await page.reload();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  // Handed on to next week right here: the task leaves the cell.
  const row = page.locator(`[data-task-row="${task.id}"]`);
  await row.getByRole("button", { name: `Schnell ändern: ${title}` }).click();
  await page.getByRole("button", { name: "Nächste Woche" }).last().click();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
});

test("the week is looked at, narrowed and copied (D12)", async ({ page, account }, testInfo) => {
  const tag = `${testInfo.project.name} ${String(Date.now())}`;
  const project = (await (
    await account.api.post("/api/projects", {
      data: { name: `Woche ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const add = async (title: string, changes: object) => {
    const { id } = (await (
      await account.api.post(`/api/projects/${project.id}/tasks`, { data: { title } })
    ).json()) as { id: string };
    const changed = await account.api.patch(`/api/tasks/${id}`, { data: changes });
    expect(changed.status()).toBe(200);
    return id;
  };
  await add(`Fertig ${tag}`, { done: true });
  const late = await add(`Zu spät ${tag}`, { due: { date: "2025-01-07" } });

  await page.goto("/reports/time");
  await page.getByRole("link", { name: "Woche", exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/week$/);
  const done = page.getByRole("region", { name: /^Erledigt/ });
  const overdue = page.getByRole("region", { name: /^Überfällig/ });
  await expect(done.getByRole("link", { name: `Fertig ${tag}` })).toBeVisible();
  await expect(overdue.getByRole("link", { name: `Zu spät ${tag}` })).toBeVisible();
  await page.mouse.move(0, 0);
  await atRest(page);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Kopieren: Wochenbericht" }).click();
  await expect(page.getByRole("button", { name: "Kopiert: Wochenbericht" })).toBeVisible();

  // The week before: what is overdue stays, what was done this week goes. The address keeps it.
  await page.getByRole("button", { name: "Vorige Woche" }).click();
  await expect(done.getByRole("link", { name: `Fertig ${tag}` })).toHaveCount(0);
  const main = page.getByRole("main");
  // The switches, not a group of the same name in the list below.
  const part = (name: RegExp) => main.locator("label").filter({ hasText: name });
  await part(/^Meine Aufgaben$/).click();
  await part(/^Kunde$/).click();
  await expect(overdue.getByRole("heading", { name: "Ohne Kunde" })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/woche=.*umfang=mine.*nach=customer/);
  await overdue.getByRole("link", { name: `Zu spät ${tag}` }).click();
  await expect(page).toHaveURL(new RegExp(late));
});

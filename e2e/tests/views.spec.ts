import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { taskPanel } from "../support/task.js";

// B2 in the interface: the fixed views across all projects the user can see.
// The test account is shared by the tests of a worker, so every check goes by this test's
// own titles, never by "the whole list".

test("Geplant, Wichtig and Mir zugewiesen collect tasks across projects (B2)", async ({
  page,
  account,
  playwright,
  baseURL,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const me = (await (await account.api.get("/api/auth/me")).json()) as { id: string };
  const project = async (name: string) =>
    (
      (await (
        await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
      ).json()) as { id: string }
    ).id;
  const first = await project(`Ansichten A ${tag}`);
  const second = await project(`Ansichten B ${tag}`);
  const day = (offset: number) => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(
      new Date(),
    );
    const date = new Date(`${today}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const add = (projectId: string, title: string, extra: object = {}) =>
    account.api.post(`/api/projects/${projectId}/tasks`, { data: { title, ...extra } });
  await add(first, `Überfällig ${tag}`, { due: { date: day(-3), time: null } });
  await add(second, `Heute ${tag}`, { due: { date: day(0), time: null } });
  await add(first, `Morgen ${tag}`, { due: { date: day(1), time: null } });
  await add(second, `Wichtig ${tag}`, { starred: true });
  await add(first, `Für mich ${tag}`, { assigneeIds: [me.id] });
  await add(first, `Ohne alles ${tag}`);

  // Geplant: grouped by day, each row names its project.
  await page.goto("/planned");
  const main = page.getByRole("main");
  const group = (name: string) => main.getByRole("region", { name, exact: true });
  await expect(
    group("Überfällig").getByRole("link", { name: new RegExp(`Überfällig ${tag}`) }),
  ).toBeVisible();
  await expect(
    group("Heute").getByRole("link", { name: new RegExp(`Heute ${tag}`) }),
  ).toBeVisible();
  await expect(
    group("Morgen").getByRole("link", { name: new RegExp(`Morgen ${tag}`) }),
  ).toBeVisible();
  await expect(
    group("Heute")
      .getByRole("listitem")
      .filter({ hasText: `Heute ${tag}` }),
  ).toContainText(`Ansichten B ${tag}`);
  await expect(main.getByText(`Wichtig ${tag}`)).toHaveCount(0);
  await expect(main.getByText(`Ohne alles ${tag}`)).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(0);

  // The narrower looks.
  const filters = main.getByRole("navigation", { name: "Auswahl" });
  await filters.getByRole("link", { name: /^Überfällig/ }).click();
  await expect(page).toHaveURL(/\/planned\?zeige=overdue$/);
  await expect(main.getByRole("link", { name: new RegExp(`Überfällig ${tag}`) })).toBeVisible();
  await expect(main.getByText(`Heute ${tag}`)).toHaveCount(0);
  await filters.getByRole("link", { name: /^Heute/ }).click();
  await expect(main.getByRole("link", { name: new RegExp(`Heute ${tag}`) })).toBeVisible();
  await expect(main.getByText(`Morgen ${tag}`)).toHaveCount(0);
  await expectNoAccessibilityViolations(page);

  // Checking off in a view: the task leaves the view, which lists open tasks.
  await main.getByRole("checkbox", { name: `Erledigt: Heute ${tag}` }).click();
  await expect(main.getByText(`Heute ${tag}`)).toHaveCount(0);

  // Wichtig and Mir zugewiesen.
  await page.goto("/important");
  await expect(main.getByRole("link", { name: new RegExp(`Wichtig ${tag}`) })).toBeVisible();
  await expect(main.getByText(`Für mich ${tag}`)).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  // Taking the star away removes the task from the view.
  await main.getByRole("button", { name: `Wichtig, Markierung entfernen: Wichtig ${tag}` }).click();
  await expect(main.getByText(`Wichtig ${tag}`)).toHaveCount(0);

  await page.goto("/assigned");
  await expect(main.getByRole("link", { name: new RegExp(`Für mich ${tag}`) })).toBeVisible();
  await expect(main.getByText(`Morgen ${tag}`)).toHaveCount(0);
  // The row leads to the task.
  await main.getByRole("link", { name: new RegExp(`Für mich ${tag}`) }).click();
  await expect(taskPanel(page, `Für mich ${tag}`)).toBeVisible();

  // Somebody without access to these private projects finds none of it in their views.
  const max = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  for (const view of ["today", "planned", "important", "assigned", "overdue"]) {
    const response = await max.get(`/api/views/${view}`);
    expect(response.status()).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain(tag);
  }
  await max.dispose();
});

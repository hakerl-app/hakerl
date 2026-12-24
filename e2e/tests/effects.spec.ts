import type { APIRequestContext, Page } from "@playwright/test";

import { expect, test } from "../support/fixtures.js";

// J6: effects on the board. They lie over the content, take no click, hold no action up and
// run under the same Content-Security-Policy as the rest of the app.

interface Board {
  columns: { id: string; name: string }[];
  tasks: { id: string; title: string }[];
}

/** A project with Alpha (high), Beta and Gamma in "Offen", made through the API. */
async function makeBoard(api: APIRequestContext, name: string) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const { columns } = (await (await api.get(`/api/projects/${id}/board`)).json()) as Board;
  const open = columns.find((entry) => entry.name === "Offen")?.id ?? "";
  for (const title of ["Alpha", "Beta", "Gamma"]) {
    const task = (await (
      await api.post(`/api/projects/${id}/tasks`, { data: { title, columnId: open } })
    ).json()) as { id: string };
    if (title === "Alpha") await api.patch(`/api/tasks/${task.id}`, { data: { priority: "HIGH" } });
  }
  return id;
}

/** What the browser says about the security rules of the page while the test runs. */
function policyViolations(page: Page) {
  const found: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) found.push(message.text());
  });
  page.on("pageerror", (error) => found.push(error.message));
  return found;
}

const card = (page: Page, title: string) =>
  page.locator("[data-task-row]").filter({ has: page.getByRole("article", { name: title }) });

/** The canvas of the confetti: canvas-confetti puts it straight into the body. */
const confetti = (page: Page) => page.locator("body > canvas");

test("a high card pulses; ticks let confetti fly and count a streak, under the CSP (J6)", async ({
  page,
  account,
}, testInfo) => {
  const violations = policyViolations(page);
  const id = await makeBoard(account.api, `Effekte ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);

  // The pulse at the edge: in the accent for "Hoch"; the word for the priority stays.
  await expect(card(page, "Alpha")).toHaveAttribute("data-pulse", "accent");
  await expect(card(page, "Alpha")).toContainText("Hoch");
  await expect(card(page, "Beta")).not.toHaveAttribute("data-pulse");

  // The tick: the task is done at once, the confetti flies over the page and takes no click.
  await page.getByRole("checkbox", { name: "Erledigt: Alpha" }).click();
  await expect(page.getByRole("checkbox", { name: "Erledigt: Alpha" })).toBeChecked();
  await expect(confetti(page)).toHaveCount(1);
  await expect(confetti(page)).toHaveCSS("pointer-events", "none");
  // At most 1.2 seconds, then it is gone.
  await expect(confetti(page)).toHaveCount(0, { timeout: 3000 });

  // The second one within five minutes makes a streak, next to the title.
  await page.getByRole("checkbox", { name: "Erledigt: Beta" }).click();
  await expect(page.locator("header [data-streak]")).toHaveText("2 × Hakerl");
  await page.getByRole("checkbox", { name: "Erledigt: Gamma" }).click();
  await expect(page.locator("header [data-streak]")).toHaveText("3 × Hakerl");

  // canvas-confetti runs without a worker of its own: worker-src 'self' stays as it is.
  expect(violations).toEqual([]);
});

test("with „Bewegung reduzieren“ on the device nothing pulses, flies or counts (J6)", async ({
  page,
  account,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const id = await makeBoard(account.api, `Ruhig ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/projects/${id}`);
  await expect(page.getByRole("checkbox", { name: "Erledigt: Alpha" })).toBeVisible();
  await expect(page.locator("[data-pulse]")).toHaveCount(0);

  await page.getByRole("checkbox", { name: "Erledigt: Alpha" }).click();
  await page.getByRole("checkbox", { name: "Erledigt: Beta" }).click();
  await expect(page.getByRole("checkbox", { name: "Erledigt: Beta" })).toBeChecked();
  await expect(confetti(page)).toHaveCount(0);
  await expect(page.locator("[data-streak]")).toHaveCount(0);
  // The undo notice of V52 is no effect: it stays.
  await expect(page.locator("[data-undo]")).toBeVisible();
});

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { freshAccount } from "../support/fresh-account.js";

// B12: the focus tunnel goes through the open tasks of "Mein Tag", one after the other.

test("the tunnel ticks off the tasks of the day, one after the other (B12)", async ({
  browser,
}, testInfo) => {
  const { context, api, inboxId, page } = await freshAccount(
    browser,
    testInfo.project.use.baseURL ?? "",
  );
  for (const title of ["Router tauschen", "Angebot schreiben"]) {
    const task = (await (
      await api.post(`/api/projects/${inboxId}/tasks`, { data: { title } })
    ).json()) as { id: string };
    await api.post("/api/my-day", { data: { taskId: task.id } });
  }
  await page.goto("/my-day");
  await page.getByRole("button", { name: "Fokus" }).click();
  const tunnel = page.getByRole("dialog", { name: "Fokus" });
  await expect(tunnel).toContainText("Aufgabe 1 von 2");
  await expect(tunnel.getByRole("timer")).toHaveText("25:00");
  await expect(tunnel.getByRole("button", { name: "Starten" })).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The space bar starts the timer; it runs down.
  await page.keyboard.press(" ");
  await expect(tunnel.getByRole("button", { name: "Anhalten" })).toBeVisible();
  await expect(tunnel.getByRole("timer")).toHaveText("24:59");

  // "Erledigt" ticks the first off, Ctrl+Enter the second; then the tunnel is over.
  await tunnel.getByRole("button", { name: "Erledigt" }).click();
  await expect(tunnel.getByRole("heading", { name: "Angebot schreiben" })).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(tunnel.getByRole("heading", { name: "2 Aufgaben erledigt" })).toBeVisible();
  // The server follows the screen.
  await expect
    .poll(async () => {
      const myDay = (await (await api.get("/api/my-day")).json()) as {
        tasks: { done: boolean }[];
      };
      return myDay.tasks.map((task) => task.done);
    })
    .toEqual([true, true]);

  await tunnel.getByRole("button", { name: "Fertig" }).click();
  await expect(tunnel).toHaveCount(0);
  await context.close();
});

import type { APIRequestContext } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// A14 in the browser: a task waits for another one of its board and belongs to one of another
// project; the card says "Wartet auf 1"; a circle is refused in words.

async function makeProject(api: APIRequestContext, name: string, titles: readonly string[]) {
  const { id } = (await (
    await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const tasks: Record<string, string> = {};
  for (const title of titles) {
    tasks[title] = (
      (await (await api.post(`/api/projects/${id}/tasks`, { data: { title } })).json()) as {
        id: string;
      }
    ).id;
  }
  return { id, tasks };
}

test("dependencies are added in the task, across projects, and a circle is refused (A14)", async ({
  page,
  account,
}, testInfo) => {
  const stamp = `${testInfo.project.name} ${String(Date.now())}`;
  const website = await makeProject(account.api, `Website ${stamp}`, ["Konzept", "Umsetzung"]);
  await makeProject(account.api, `Intern ${stamp}`, [`Hosting buchen ${stamp}`]);

  await page.goto(`/tasks/${website.tasks["Umsetzung"] ?? ""}`);
  await expect(page.getByRole("button", { name: "Abhängigkeit hinzufügen" })).toBeVisible();
  await page.getByRole("button", { name: "Abhängigkeit hinzufügen" }).click();
  let dialog = page.getByRole("dialog", { name: "Abhängigkeit hinzufügen" });
  await expect(dialog.getByRole("combobox", { name: "Art" })).toHaveText(/Wartet auf/);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await dialog.getByRole("button", { name: /Konzept/ }).click();
  await expect(dialog).toHaveCount(0);
  const list = page.getByRole("list", { name: "Abhängigkeiten" });
  await expect(list.getByRole("listitem")).toHaveText([/Wartet auf\s*Konzept/]);

  // "Gehört zu" a task of another project, found by the search.
  await page.getByRole("button", { name: "Abhängigkeit hinzufügen" }).click();
  dialog = page.getByRole("dialog", { name: "Abhängigkeit hinzufügen" });
  await dialog.getByRole("combobox", { name: "Art" }).click();
  await page.getByRole("option", { name: "Gehört zu" }).click();
  await dialog.getByRole("searchbox", { name: "Aufgabe suchen" }).fill(`Hosting buchen ${stamp}`);
  await dialog.getByRole("button", { name: new RegExp(`Hosting buchen ${stamp}`) }).click();
  await expect(list.getByRole("listitem")).toHaveText([
    /Wartet auf\s*Konzept/,
    new RegExp(`Gehört zu\\s*Hosting buchen ${stamp}\\s*Intern`),
  ]);
  await expectNoAccessibilityViolations(page);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // "Konzept" cannot wait for "Umsetzung": that would be a circle.
  await page.goto(`/tasks/${website.tasks["Konzept"] ?? ""}`);
  await expect(page.getByRole("list", { name: "Abhängigkeiten" }).getByRole("listitem")).toHaveText(
    [/Blockiert\s*Umsetzung/],
  );

  // The card of "Umsetzung" waits for one task.
  await page.goto(`/projects/${website.id}`);
  const card = page
    .getByRole("group", { name: "Board" })
    .getByRole("article", { name: "Umsetzung" });
  await expect(card).toContainText("Wartet auf 1");
});

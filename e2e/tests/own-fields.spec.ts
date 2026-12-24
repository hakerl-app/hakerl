import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { unfoldDetails } from "../support/task.js";

// Own fields in the task view (A15, plan step 10): a number with a comma and a
// value of a choice are set and stored. On desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`own fields are set in the task (A15, ${scheme})`, async ({ page, account }, testInfo) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
    };
    const tag = `${testInfo.project.name}-${scheme}-${String(Date.now())}`;
    const { id: projectId } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Werte ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    await account.api.post(`/api/projects/${projectId}/fields`, {
      data: { name: "Aufwand", kind: "NUMBER" },
    });
    await account.api.post(`/api/projects/${projectId}/fields`, {
      data: { name: "Status", kind: "CHOICE", options: ["Offen", "Zugesagt"] },
    });
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title: "Router" } })
    ).json()) as { id: string };

    await page.goto(`/tasks/${taskId}`);
    await unfoldDetails(page);
    await page.getByRole("button", { name: "Aufwand hinzufügen" }).click();
    const effort = page.getByRole("dialog", { name: "Aufwand" });
    await effort.getByRole("textbox", { name: "Aufwand" }).fill("2,5");
    await check("Feld Zahl offen");
    await effort.getByRole("button", { name: "Speichern" }).click();
    await expect(effort).toBeHidden();
    await expect(page.locator(`[data-detail^="field-"]`).first()).toContainText("2,5");

    await page.getByRole("button", { name: "Status hinzufügen" }).click();
    const status = page.getByRole("dialog", { name: "Status" });
    await choose(status.getByRole("combobox", { name: "Status" }), "Zugesagt");
    await expect(status).toBeHidden();
    await expect(page.getByRole("button", { name: /^Status\s*:/ })).toContainText("Zugesagt");
    await check("Aufgabe mit Feldern");

    const stored = (await (await account.api.get(`/api/tasks/${taskId}`)).json()) as {
      fields: Record<string, unknown>;
    };
    expect(Object.values(stored.fields)).toContain(2.5);
  });
}

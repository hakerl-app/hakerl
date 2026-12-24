import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Rules (E3, plan step 7): a rule "Wenn das Label … gesetzt wird: Priorität
// Hoch" is made in the settings of a project; when the label is set, the card on the open board
// shows the new priority without a reload. On desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a rule is made and acts without a reload (E3, ${scheme})`, async ({
    page,
    account,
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
    const { id: projectId } = (await (
      await account.api.post("/api/projects", {
        data: { name: `Regeln ${tag}`, visibility: "PRIVATE" },
      })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title: "Router" } })
    ).json()) as { id: string };
    const labelName = `Dringend ${tag}`;
    const { id: labelId } = (await (
      await account.api.post("/api/labels", { data: { name: labelName, color: "rot" } })
    ).json()) as { id: string };

    await page.goto(`/projects/${projectId}/settings`);
    const section = page.getByRole("region", { name: "Regeln" });
    await expect(section.getByRole("heading", { name: "Noch keine Regeln" })).toBeVisible();
    await check("Regeln, leer");
    await section.getByRole("button", { name: "Regel anlegen" }).click();
    const dialog = page.getByRole("dialog", { name: "Regel anlegen" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Dringend nach oben");
    await choose(dialog.getByRole("combobox", { name: "Label des Auslösers" }), labelName);
    // The first action starts as "Priorität setzen" on "Hoch".
    await check("Regel anlegen");
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(dialog).toBeHidden();
    const list = section.getByRole("list", { name: "Regeln" });
    await expect(list).toContainText(`Wenn das Label „${labelName}“ gesetzt wird: Priorität Hoch`);
    await expect(
      list.getByRole("switch", { name: "Regel „Dringend nach oben“ an" }),
    ).toHaveAttribute("aria-checked", "true");
    await check("Regeln mit einer Regel");

    // The rules by time (E6): each with what it needs.
    await section.getByRole("button", { name: "Regel anlegen" }).click();
    await dialog.getByRole("textbox", { name: "Name" }).fill("Nachfassen");
    const trigger = dialog.getByRole("combobox", { name: "Auslöser", exact: true });
    await choose(trigger, "Vor dem Termin");
    await check("Regel vor dem Termin");
    await choose(trigger, "Lange unverändert");
    await check("Regel lange unverändert");
    await choose(trigger, "Jede Woche");
    await choose(dialog.getByRole("combobox", { name: "Wochentag des Auslösers" }), "Freitag");
    await check("Regel jede Woche");
    await dialog.getByRole("button", { name: "Anlegen" }).click();
    await expect(dialog).toBeHidden();
    await expect(list).toContainText("Jeden Freitag für alle offenen Aufgaben: Priorität Hoch");

    // The board stays open; the label comes from elsewhere, the rule follows by itself.
    await page.goto(`/projects/${projectId}`);
    const card = page.getByRole("article", { name: "Router" });
    await expect(card).toBeVisible();
    await expect(card).not.toContainText("Hoch");
    const changed = await account.api.patch(`/api/tasks/${taskId}`, {
      data: { labelIds: [labelId] },
    });
    expect(changed.ok()).toBe(true);
    await expect(card).toContainText("Hoch", { timeout: 30_000 });
    const stored = (await (await account.api.get(`/api/tasks/${taskId}/history`)).json()) as {
      entries: { field: string | null; via: { kind: string; name: string | null } | null }[];
    };
    expect(stored.entries.find((entry) => entry.field === "priority")?.via).toEqual({
      kind: "RULE",
      name: "Dringend nach oben",
    });

    if (measure) checkInventory(all);
  });
}

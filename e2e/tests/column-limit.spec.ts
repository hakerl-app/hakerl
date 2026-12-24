import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { expect, test } from "../support/fixtures.js";
import { openColumnMenu } from "../support/project-menu.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The limit of a column (C13, plan step 5): set in a small field in the head
// of the column, shown as "2/2" when reached and with a warning sign when exceeded, in words
// for screen readers. A card can be dragged in all the same. Desktop and phone, light and dark.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`the limit of a column is set, reached and exceeded (C13, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    const name = `Höchstzahl ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const { id } = (await (
      await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    const { columns } = (await (await account.api.get(`/api/projects/${id}/board`)).json()) as {
      columns: { id: string; name: string }[];
    };
    const column = (title: string) => columns.find((entry) => entry.name === title)?.id ?? "";
    for (const [title, where] of [
      ["Alpha", "Offen"],
      ["Beta", "Offen"],
      ["Xenon", "In Arbeit"],
      ["Yttrium", "In Arbeit"],
    ] as const) {
      await account.api.post(`/api/projects/${id}/tasks`, {
        data: { title, columnId: column(where) },
      });
    }
    await page.goto(`/projects/${id}`);
    const board = page.getByRole("group", { name: "Board" });
    const count = board
      .getByRole("region", { name: "In Arbeit", exact: true })
      .locator("[data-column-limit]");
    const tab = page.getByRole("toolbar", { name: "Spalten" }).getByRole("button", {
      name: /^In Arbeit/,
    });
    await expect(board.getByRole("article", { name: "Xenon" })).toBeAttached();

    // The menu of the column opens a small field in its head, with the help below it.
    const menu = await openColumnMenu(page, "In Arbeit");
    await menu.getByRole("menuitem", { name: "Höchstzahl …" }).click();
    const field = page.getByRole("textbox", { name: "Höchstzahl für In Arbeit" });
    await expect(field).toBeFocused();
    await expect(page.getByText("Leer heißt: ohne Höchstzahl.")).toBeVisible();
    await check("Höchstzahl im Kopf der Spalte");
    await field.fill("2");
    await page.keyboard.press("Enter");
    await expect(field).toBeHidden();
    await expect(count).toHaveAttribute("data-column-limit", "reached");
    await expect(count).toHaveAttribute(
      "title",
      "2 von höchstens 2 offenen Karten, Höchstzahl erreicht",
    );
    if (phone) {
      await expect(tab).toHaveAccessibleName(
        "In Arbeit 2 von höchstens 2 offenen Karten, Höchstzahl erreicht",
      );
    } else {
      await expect(count.locator(':scope > span[aria-hidden="true"]')).toHaveText("2/2");
    }
    await check("Höchstzahl erreicht");

    // A third card is dragged in all the same; the announcement and the head say so.
    if (phone) {
      await page
        .getByRole("toolbar", { name: "Spalten" })
        .getByRole("button", { name: /^Offen/ })
        .click();
    }
    await pickUp(page, board.getByRole("button", { name: "Karte verschieben: Alpha" }));
    const spoken = page.getByRole("status").filter({ hasText: "Alpha" });
    await expect(spoken).toHaveText("Alpha: Spalte Offen, Stelle 1 von 2.");
    await page.keyboard.press("ArrowRight");
    await expect(spoken).toContainText("Spalte In Arbeit");
    await expect(spoken).toContainText("Höchstzahl überschritten.");
    await page.keyboard.press("Space");
    await expect(spoken).toContainText("Alpha abgelegt in Spalte In Arbeit");
    await expect(count).toHaveAttribute("data-column-limit", "over");
    await expect(count).toHaveAttribute(
      "title",
      "3 von höchstens 2 offenen Karten, Höchstzahl überschritten",
    );
    if (phone) {
      await expect(tab).toHaveAccessibleName(
        "In Arbeit 3 von höchstens 2 offenen Karten, Höchstzahl überschritten",
      );
    } else {
      await expect(count.locator(':scope > span[aria-hidden="true"]')).toHaveText("3/2");
      // The colour is never the only sign: the warning sign stands in front.
      await expect(count.locator("svg")).toBeVisible();
    }
    await expect
      .poll(async () => {
        const stored = (await (await account.api.get(`/api/projects/${id}/board`)).json()) as {
          tasks: { title: string; columnId: string }[];
        };
        return stored.tasks.filter((task) => task.columnId === column("In Arbeit")).length;
      })
      .toBe(3);
    await check("Höchstzahl überschritten");

    // "Höchstzahl entfernen": the head counts the cards as before.
    const again = await openColumnMenu(page, "In Arbeit");
    await again.getByRole("menuitem", { name: "Höchstzahl entfernen" }).click();
    await expect(count).toHaveCount(0);

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/planned");
      await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

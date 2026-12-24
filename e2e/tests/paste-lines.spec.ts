import type { Page } from "@playwright/test";

import { allowClipboard } from "../support/clipboard.js";
import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Pasting several lines (B8, plan step 3): a question first, then one task
// per line in order, with quick entry (B4), and one "Rückgängig" for all. In the inbox, in a
// column of a board and on "Mein Tag"; desktop and phone, light and dark. The account is
// shared by the tests of a worker, so every check goes by this test's own titles.

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

/** Puts the text into the clipboard and pastes it into the field that has the focus. */
async function pasteInto(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.keyboard.press("ControlOrMeta+V");
}

for (const scheme of ["light", "dark"] as const) {
  test(`several pasted lines become tasks after a question (B8, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    await allowClipboard(page);
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    const tag = `${testInfo.project.name}-${scheme}-${Date.now()}`;
    const inbox = (await (await account.api.get("/api/inbox")).json()) as { id: string };
    const titlesIn = async (projectId: string) => {
      const board = (await (await account.api.get(`/api/projects/${projectId}/board`)).json()) as {
        tasks: { title: string; position: number; priority: string; dueDate: string | null }[];
      };
      return board.tasks
        .filter((task) => task.title.includes(tag))
        .sort((a, b) => a.position - b.position);
    };

    // The inbox: three lines with bullets, one of them with a day, a time and a priority.
    await page.goto("/inbox");
    const field = page.getByRole("textbox", { name: "Neue Aufgabe", exact: true });
    await field.click();
    await pasteInto(
      page,
      [`- Drucker ${tag}`, `- morgen 9 Uhr Angebot ${tag} !hoch`, `- Vertrag ${tag}`].join("\n"),
    );
    const question = page.getByRole("dialog", { name: "3 Aufgaben anlegen?" });
    await expect(question).toBeVisible();
    await expect(question).toContainText("Jede Zeile wird eine Aufgabe in „Meine Aufgaben“.");
    await expect(question.getByRole("button", { name: "3 Aufgaben anlegen" })).toBeFocused();
    await check("Rückfrage beim Einfügen");
    await page.keyboard.press("Enter");
    await expect(question).toBeHidden();
    // Nothing was pasted into the field itself, and it has the focus again.
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await expect
      .poll(async () => (await titlesIn(inbox.id)).map((task) => task.title))
      .toEqual([`Drucker ${tag}`, `Angebot ${tag}`, `Vertrag ${tag}`]);
    const offer = (await titlesIn(inbox.id))[1];
    expect(offer?.priority).toBe("HIGH");
    expect(offer?.dueDate).not.toBeNull();
    // "Rückgängig" puts all three into the trash at once.
    const notice = page.locator("[data-undo]").filter({ hasText: "3 Aufgaben angelegt." });
    await notice.getByRole("button", { name: "Rückgängig" }).click();
    await expect.poll(async () => (await titlesIn(inbox.id)).length).toBe(0);

    // A column of a board: the question names project and column.
    const created = await account.api.post("/api/projects", {
      data: { name: `Einfügen ${tag}`, visibility: "PRIVATE" },
    });
    const { id: projectId } = (await created.json()) as { id: string };
    await page.goto(`/projects/${projectId}`);
    if (phone) {
      await page.getByRole("textbox", { name: "Neue Aufgabe in Offen" }).click();
    } else {
      await page.getByRole("button", { name: "Aufgabe in Offen anlegen" }).click();
      await expect(page.getByRole("textbox", { name: "Neue Aufgabe in Offen" })).toBeFocused();
    }
    await pasteInto(page, `Karte eins ${tag}\nKarte zwei ${tag}`);
    const onBoard = page.getByRole("dialog", { name: "2 Aufgaben anlegen?" });
    await expect(onBoard).toContainText(`in „Einfügen ${tag}“, Spalte „Offen“.`);
    await onBoard.getByRole("button", { name: "2 Aufgaben anlegen" }).click();
    await expect(onBoard).toBeHidden();
    await expect
      .poll(async () => (await titlesIn(projectId)).map((task) => task.title))
      .toEqual([`Karte eins ${tag}`, `Karte zwei ${tag}`]);

    // "Mein Tag": the tasks go into the inbox and onto the list of today.
    await page.goto("/my-day");
    await page.getByRole("textbox", { name: "Neue Aufgabe für heute" }).click();
    await pasteInto(page, `Tagesnotiz eins ${tag}\nTagesnotiz zwei ${tag}`);
    const forToday = page.getByRole("dialog", { name: "2 Aufgaben anlegen?" });
    await expect(forToday).toContainText("für heute");
    await forToday.getByRole("button", { name: "2 Aufgaben anlegen" }).click();
    await expect(forToday).toBeHidden();
    const today = page.getByRole("main").getByRole("region", { name: "Heute", exact: true });
    await expect(today.getByText(`Tagesnotiz eins ${tag}`)).toBeVisible();
    await expect(today.getByText(`Tagesnotiz zwei ${tag}`)).toBeVisible();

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

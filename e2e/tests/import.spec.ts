import type { Page } from "@playwright/test";

import { expectColumns } from "../support/board.js";
import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { xlsx } from "../support/import-files.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The import (F3) in the browser: Neues Projekt → Aus Datei. A plan from Planner (.xlsx) and a
// board from Trello (.json) are previewed and become projects. On desktop and phone, light and
// dark: nothing beyond the edge, targets of 44 px and contrast (axe); light on desktop also the
// looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A plan as Planner exports it: three tasks in two buckets, one of them done. */
function plan(name: string, email: string): Buffer {
  return xlsx([
    ["Planname", name],
    [],
    [
      "Aufgabenname",
      "Bucketname",
      "Fortschritt",
      "Priorität",
      "Zugewiesen an",
      "Checklistenelemente",
      "Beschreibung",
    ],
    [
      "Vertrag prüfen",
      "Offen",
      "Nicht begonnen",
      "Dringend",
      `${email};max.steiner@hakerl.example;Lea Wolf`,
      "Seite 1;Seite 2",
      "Erst lesen",
    ],
    ["Daten übernehmen", "In Arbeit", "In Bearbeitung", "Mittel", email, null, null],
    ["Altes System abschalten", "In Arbeit", "Abgeschlossen", "Niedrig", null, null, null],
  ]);
}

/** A board as Trello exports it: two lists, a card with a link and an archived card. */
function board(name: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      name,
      lists: [
        { id: "l1", name: "Ideen", pos: 1 },
        { id: "l2", name: "Umsetzung", pos: 2 },
      ],
      labels: [],
      members: [{ id: "m1", fullName: "Max Steiner" }],
      cards: [
        {
          id: "c1",
          name: "Startseite",
          idList: "l1",
          idMembers: ["m1"],
          attachments: [{ name: "Entwurf", url: "https://example.com/entwurf" }],
        },
        { id: "c2", name: "Impressum", idList: "l2" },
        { id: "c3", name: "Alter Banner", idList: "l2", closed: true },
      ],
      actions: [
        {
          type: "commentCard",
          date: "2026-06-01T10:00:00.000Z",
          data: { text: "Bitte bis Freitag", card: { id: "c1" } },
          memberCreator: { fullName: "Max Steiner" },
        },
      ],
    }),
  );
}

for (const scheme of ["light", "dark"] as const) {
  test(`a Planner plan and a Trello board become projects (F3, ${scheme})`, async ({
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
    const suffix = `${testInfo.project.name} ${scheme}`;

    // Planner: the preview first, then the project.
    await page.goto("/projects/new");
    await page.getByRole("radio", { name: "Aus Datei" }).check();
    await expect(
      page.getByText("Höchstens 10 MB. Die Datei wird nicht gespeichert."),
    ).toBeVisible();
    await check("Neues Projekt aus Datei");
    const planName = `Umzug ${suffix}`;
    await page
      .getByLabel("Datei wählen")
      .setInputFiles({ name: "Umzug.xlsx", mimeType: XLSX, buffer: plan(planName, account.email) });
    const preview = page.getByRole("region", { name: "Vorschau" });
    await expect(preview.getByRole("heading", { name: "Vorschau" })).toBeFocused();
    await expect(preview).toContainText("3 Aufgaben · davon 1 erledigt · 2 Unteraufgaben");
    await expect(preview).toContainText("Offen · In Arbeit · Erledigt");
    await expect(preview).toContainText(
      `zuständig: ${account.name} · ohne Zugriff, nicht zuständig: Max Steiner · nicht gefunden: Lea Wolf`,
    );
    await expect(page.getByRole("textbox", { name: "Name des Projekts" })).toHaveValue(planName);
    await check("Vorschau des Imports aus Planner");
    // In a team project Max can be responsible, too.
    await page.getByRole("radio", { name: /^Team/ }).check();
    await expect(preview).toContainText(`zuständig: ${account.name}, Max Steiner`);
    await page.getByRole("radio", { name: /^Privat/ }).check();
    await expect(preview).toContainText("ohne Zugriff, nicht zuständig: Max Steiner");
    await page.getByRole("button", { name: "Projekt anlegen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: planName })).toBeVisible();
    await expectColumns(page, ["Offen", "In Arbeit", "Erledigt"]);
    await expect(page.getByText("Vertrag prüfen")).toBeVisible();

    // Trello: an archived card stays out, and the notes say so.
    await page.goto("/projects/new");
    await page.getByRole("radio", { name: "Aus Datei" }).check();
    const boardName = `Website ${suffix}`;
    await page.getByLabel("Datei wählen").setInputFiles({
      name: "board.json",
      mimeType: "application/json",
      buffer: board(boardName),
    });
    await expect(preview).toContainText("2 Aufgaben · 1 Kommentar · 1 Link");
    await expect(preview.getByRole("list", { name: "Hinweise" })).toContainText(
      "1 archivierte Karte bleibt weg.",
    );
    await expect(page.getByText("board.json · Trello")).toBeVisible();
    await check("Vorschau des Imports aus Trello");
    await page.getByRole("button", { name: "Projekt anlegen" }).click();
    await expect(page.getByRole("heading", { level: 1, name: boardName })).toBeVisible();
    await expectColumns(page, ["Ideen", "Umsetzung", "Erledigt"]);

    // A file of another kind: the reason stands at the field.
    await page.goto("/projects/new");
    await page.getByRole("radio", { name: "Aus Datei" }).check();
    await page
      .getByLabel("Datei wählen")
      .setInputFiles({ name: "kaputt.xlsx", mimeType: XLSX, buffer: Buffer.from("kein zip") });
    await expect(
      page.getByText(
        "Diese Datei lässt sich nicht lesen. Ist es der Export aus Planner oder Trello?",
      ),
    ).toBeVisible();
    await check("Import einer kaputten Datei");

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import {
  closeTask,
  detailRow,
  openDetail,
  projectLink,
  taskPanel,
  unfoldDetails,
} from "../support/task.js";
import { choose } from "../support/select.js";

// A5 in the interface: a repeating task creates its successor when it is checked off.

test("a weekly task is checked off and the next one appears at once (A5)", async ({
  page,
  account,
}, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Wiederholung ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  // Due on Monday 30 November 2026.
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Sicherung prüfen", due: { date: "2026-11-30", time: null } },
    })
  ).json()) as { id: string };
  const withItem = (await (
    await account.api.post(`/api/tasks/${task.id}/subtasks`, { data: { title: "Protokoll lesen" } })
  ).json()) as { subtasks: { id: string }[] };
  await account.api.patch(`/api/subtasks/${withItem.subtasks[0]?.id ?? ""}`, {
    data: { done: true },
  });

  await page.goto(`/tasks/${task.id}`);
  // Without a repetition the detail is a button with a plus (V32).
  await unfoldDetails(page);
  await expect(page.getByRole("button", { name: "Wiederholung hinzufügen" })).toBeVisible();
  const section = await openDetail(page, "Wiederholung");
  await expect(section.getByText("Keine Wiederholung.")).toBeVisible();

  // Weekly; the weekday of the due date is preselected, Thursday is added.
  await choose(section.getByRole("combobox", { name: "Wiederholen" }), "Wöchentlich");
  const days = section.getByRole("group", { name: "Wochentage" });
  await expect(days.getByRole("checkbox", { name: "Montag" })).toBeChecked();
  await days.getByText("Donnerstag", { exact: true }).click();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await section.getByRole("button", { name: "Wiederholung speichern" }).click();
  // Saved: the popup closes, the row says what is stored and has the focus.
  await expect(section).toHaveCount(0);
  await expect(detailRow(page, "Wiederholung")).toContainText(
    "Jede Woche am Montag und Donnerstag",
  );
  await expect(detailRow(page, "Wiederholung")).toBeFocused();
  await expectNoAccessibilityViolations(page);

  // In the list the task carries the repeat mark. Checking it off creates the next one.
  await projectLink(page).click();
  const rows = page.getByRole("listitem").filter({ hasText: "Sicherung prüfen" });
  await expect(rows).toHaveCount(1);
  await expect(rows.getByText("Wiederholt sich")).toBeAttached();
  await rows.getByRole("checkbox", { name: "Erledigt: Sicherung prüfen" }).click();
  await expect(rows).toHaveCount(2);
  // The done one stays, without the mark; the new one is open, due on Thursday, and repeats.
  const done = rows.filter({ has: page.getByRole("checkbox", { checked: true }) });
  const next = rows.filter({ has: page.getByRole("checkbox", { checked: false }) });
  await expect(done).toHaveCount(1);
  await expect(done.getByText("Wiederholt sich")).toHaveCount(0);
  await expect(next.getByText("Wiederholt sich")).toBeAttached();
  await expect(next.getByText("0 von 1 erledigt")).toBeAttached();
  await expect(done.getByText("1 von 1 erledigt")).toBeAttached();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The done task points to its successor.
  await done.getByRole("link", { name: /Sicherung prüfen/ }).click();
  const link = page.getByRole("link", {
    name: "Nächste Aufgabe der Reihe: fällig am Do., 03.12.2026",
  });
  // The row "Wiederholung" names the next task of the series; opened, it leads there.
  await expect(detailRow(page, "Wiederholung")).toContainText(
    "Nächste Aufgabe der Reihe: fällig am Do., 03.12.2026",
  );
  await openDetail(page, "Wiederholung");
  await expect(link).toBeVisible();
  await link.click();
  // The successor: same title, the rule, the checklist open again.
  await expect(taskPanel(page, "Sicherung prüfen")).toBeVisible();
  await expect(detailRow(page, "Wiederholung")).toContainText(
    "Jede Woche am Montag und Donnerstag",
  );
  await expect(page.getByRole("checkbox", { name: "Erledigt: Protokoll lesen" })).not.toBeChecked();

  // Taking the repetition away: checking off creates nothing more.
  const form = await openDetail(page, "Wiederholung");
  await choose(form.getByRole("combobox", { name: "Wiederholen" }), "Nie");
  await form.getByRole("button", { name: "Wiederholung entfernen" }).click();
  // Removed: the popup closes, and the detail is the button with the plus again.
  await expect(form).toHaveCount(0);
  await unfoldDetails(page);
  await expect(page.getByRole("button", { name: "Wiederholung hinzufügen" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Erledigt", exact: true }).click();
  await closeTask(page);
  await expect(rows).toHaveCount(2);
});

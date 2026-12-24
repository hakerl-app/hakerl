import { expect, type Locator, type Page } from "@playwright/test";

import { closeDate, setDate, setTime } from "./date.js";

/** The panel of the task that is open over the page it came from (U1). */
export function taskPanel(page: Page, name?: string | RegExp): Locator {
  return page.getByRole("dialog", name === undefined ? {} : { name });
}

/** Closes the task panel with its button; the page behind takes over again. */
export async function closeTask(page: Page): Promise<void> {
  const close = page.getByRole("button", { name: "Aufgabe schließen" });
  await close.click();
  await expect(close).toHaveCount(0);
}

/** On the page of a task called by its address: the link to its project, list or inbox (U8). */
export function projectLink(page: Page): Locator {
  return page.getByRole("link", { name: /^(Zum Projekt |Zur Liste |Zu „Meine Aufgaben“$)/ });
}

/** The details of a task by their names on the page. */
const DETAILS: Record<string, string> = {
  Zuständig: "assignees",
  Start: "start",
  Fälligkeit: "due",
  Labels: "labels",
  Priorität: "priority",
  Wiederholung: "recurrence",
  Erinnerungen: "reminders",
  Kunde: "customer",
};

/**
 * The row or the button of a detail of the task on screen (U1, V32), e.g. "Fälligkeit". A
 * detail that is set is a row that names the detail and its value ("Zuständig: Anna Kern");
 * an empty one is a button with a plus ("Label hinzufügen"). "Projekt" is the place of the
 * task in the top line.
 *
 * Found by its place in the page, not by its role: on a phone the popup of a detail is a
 * sheet over the task, and the row behind it is still to be read then.
 */
export function detailRow(page: Page, name: string): Locator {
  if (name === "Projekt") return page.locator("button[data-task-place]");
  const key = DETAILS[name];
  if (!key) throw new Error(`Unknown detail ${name}`);
  return page.locator(`[data-detail="${key}"] > button`);
}

/**
 * Shows the buttons of the details that are empty (V69): they wait behind "Mehr hinzufügen",
 * unless there are only one or two.
 */
export async function unfoldDetails(page: Page): Promise<void> {
  await expect(page.locator('[data-detail="assignees"]')).toBeVisible();
  const more = page.locator('[data-detail-more][aria-expanded="false"]');
  if ((await more.count()) > 0) await more.click();
}

/**
 * Opens the popup of a detail of the task on screen, unless it is open already, and gives it:
 * the people, the labels, the repetition, the reminders, the place ("Projekt"). On a phone
 * the popup is a sheet over the task: close it (Escape) before asking the task for something
 * by its role.
 *
 * The due date has no popup with a form: its row is the date field. For it the area around
 * the row is given, with the row and what it says after saving.
 */
export async function openDetail(page: Page, name: string): Promise<Locator> {
  if (name === "Fälligkeit") {
    const area = page.locator('[data-detail="due"]');
    await expect(area).toBeVisible();
    return area;
  }
  const popup = page.getByRole("dialog", { name, exact: true });
  if ((await popup.count()) === 0) {
    const row = detailRow(page, name);
    if (name !== "Projekt" && (await row.count()) === 0) await unfoldDetails(page);
    await expect(row).toBeVisible();
    await row.click();
  }
  await expect(popup).toBeVisible();
  return popup;
}

/** Closes the popup of a detail with Escape; the row it belongs to has the focus again. */
export async function closeDetail(page: Page, name: string): Promise<void> {
  const popup = page.getByRole("dialog", { name, exact: true });
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
}

/** The date field of the due date of the task on screen: its row, or its button with a plus. */
export function dueField(page: Page): Locator {
  return page.getByRole("combobox", { name: "Fälligkeit", exact: true });
}

/**
 * Sets the due date of the task on screen. The field saves at once (U1, V10): the day from
 * the calendar, the time from its field.
 */
export async function setDue(page: Page, date: string, time?: string): Promise<void> {
  const field = dueField(page);
  await setDate(field, date);
  if (time !== undefined) await setTime(field, time);
  // With a time set the calendar stays open for it; here nothing more follows.
  await closeDate(page);
  await expect(page.locator('[data-detail="due"]').getByText("Gespeichert")).toBeVisible();
}

/** Sends the task on screen to the trash with the entry in the menu of the task (V32). */
export async function trashTask(page: Page): Promise<void> {
  const menu = page.getByRole("button", { name: "Menü der Aufgabe" });
  await menu.click();
  await page.getByRole("menuitem", { name: "In den Papierkorb" }).click();
  // Nothing asks (V52): the task is gone with its view at once.
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

/** The notice with "Rückgängig" after what was just done (V52). */
export function undoNotice(page: Page): Locator {
  return page.locator("[data-undo]");
}

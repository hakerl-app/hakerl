import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { setDate, setTime } from "../support/date.js";
import { closeDetail, detailRow, openDetail, setDue, unfoldDetails } from "../support/task.js";
import { choose } from "../support/select.js";

// A4 in the interface: own reminders before the due date or at a fixed time.

test("reminders are set before the due date and at a fixed time (A4)", async ({
  page,
  account,
}, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Erinnerungen ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Router tauschen" },
    })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  // Without a reminder the detail is a button with a plus (V32).
  await unfoldDetails(page);
  await expect(page.getByRole("button", { name: "Erinnerung hinzufügen" })).toBeVisible();
  const section = await openDetail(page, "Erinnerungen");
  await expect(section.getByText("Keine Erinnerungen.")).toBeVisible();
  // The forms for a new reminder open on demand (U12); the focus goes into the first field.
  const add = section.getByRole("button", { name: "Erinnerung hinzufügen" });
  await expect(section.getByRole("combobox", { name: "Vor der Fälligkeit" })).toHaveCount(0);
  await add.click();
  await expect(section.getByRole("combobox", { name: "Vor der Fälligkeit" })).toBeFocused();
  await expect(
    section.getByText("Die Aufgabe hat noch keine Fälligkeit. Die Erinnerung wartet darauf."),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // One hour before the due date: it waits, because there is no due date yet.
  await choose(
    section.getByRole("combobox", { name: "Vor der Fälligkeit" }),
    "1 Stunde vor der Fälligkeit",
  );
  await section.getByRole("button", { name: "Hinzufügen: Erinnerung vor der Fälligkeit" }).click();
  const lead = section.getByRole("listitem").filter({ hasText: "1 Stunde vor der Fälligkeit" });
  await expect(lead).toContainText("wartet auf eine Fälligkeit");
  // Added: the forms are closed again, the focus is back on the button, the row counts.
  await expect(add).toBeFocused();
  await expect(detailRow(page, "Erinnerungen")).toContainText("1 Erinnerung");

  // With a due date the reminder gets its time: one hour earlier, on the user's clocks. The
  // popup of the reminders is closed for that, and opened again to look.
  await closeDetail(page, "Erinnerungen");
  await setDue(page, "2030-01-15", "14:00");
  await openDetail(page, "Erinnerungen");
  await expect(lead).toContainText("Di., 15.01.2030, 13:00");
  // Moving the due date moves the reminder.
  await closeDetail(page, "Erinnerungen");
  await setDue(page, "2030-01-15", "16:30");
  await openDetail(page, "Erinnerungen");
  await expect(lead).toContainText("Di., 15.01.2030, 15:30");

  // A fixed time.
  await add.click();
  const moment = section.getByRole("combobox", { name: "Zeitpunkt der Erinnerung" });
  await setDate(moment, "2030-01-10");
  await setTime(moment, "09:30");
  await expect(moment).toHaveText("Do., 10. Jan. 2030, 09:30");
  await section
    .getByRole("button", { name: "Hinzufügen: Erinnerung zum festen Zeitpunkt" })
    .click();
  const fixed = section.getByRole("listitem").filter({ hasText: "Fester Zeitpunkt" });
  await expect(fixed).toContainText("Do., 10.01.2030, 09:30");
  await expect(moment).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // A time that is over is refused, in words; the form stays open for another try.
  await add.click();
  await setDate(moment, "2020-01-01");
  await setTime(moment, "09:30");
  await section
    .getByRole("button", { name: "Hinzufügen: Erinnerung zum festen Zeitpunkt" })
    .click();
  await expect(section.getByRole("alert")).toHaveText(
    "Dieser Zeitpunkt liegt in der Vergangenheit.",
  );
  await expect(moment).toHaveAttribute("data-value", "2020-01-01");
  await expect(moment).toHaveAttribute("data-time", "09:30");
  await expectNoAccessibilityViolations(page);
  // "Abbrechen" closes the forms and gives the focus back.
  await section.getByRole("button", { name: "Abbrechen" }).click();
  await expect(add).toBeFocused();

  // Removing; the other reminder stays, also after a reload.
  await fixed.getByRole("button", { name: /^Erinnerung entfernen: Fester Zeitpunkt/ }).click();
  await expect(fixed).toHaveCount(0);
  await page.reload();
  await openDetail(page, "Erinnerungen");
  await expect(lead).toContainText("Di., 15.01.2030, 15:30");
  await expect(section.getByRole("listitem")).toHaveCount(1);
});

test("a due reminder becomes exactly one notification, by the background service itself (A4)", async ({
  account,
}, testInfo) => {
  // Waits for the real schedule (every minute), so once is enough.
  test.skip(testInfo.project.name !== "desktop", "runs once, in the desktop project");
  test.setTimeout(270_000);

  const created = await account.api.post("/api/projects", {
    data: { name: `Zustellung ${Date.now()}`, visibility: "PRIVATE" },
  });
  // Each step is checked by itself, so a failure names the step it belongs to.
  expect(created.status()).toBe(201);
  const project = (await created.json()) as { id: string };
  const title = `Erinnerung zustellen ${Date.now()}`;
  const made = await account.api.post(`/api/projects/${project.id}/tasks`, { data: { title } });
  expect(made.status()).toBe(201);
  const task = (await made.json()) as { id: string };

  // The next full minute that is at least a minute away, on the clocks of the account (Vienna).
  const at = new Date(Math.ceil((Date.now() + 60_000) / 60_000) * 60_000);
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Vienna",
    dateStyle: "short",
    timeStyle: "short",
  }).format(at);
  const [date = "", time = ""] = clock.split(" ");
  const reminder = await account.api.post(`/api/tasks/${task.id}/reminders`, {
    data: { kind: "ABSOLUTE", at: { date, time } },
  });
  expect(reminder.status(), await reminder.text()).toBe(201);
  expect(((await reminder.json()) as { remindAt: string }).remindAt).toBe(at.toISOString());

  const mine = async () => {
    const response = await account.api.get("/api/notifications");
    // An answer that is no list names itself, instead of failing as "no JSON".
    expect(response.status(), await response.text()).toBe(200);
    return ((await response.json()) as { title: string }[]).filter(
      (entry) => entry.title === title,
    );
  };
  expect(await mine()).toHaveLength(0);
  // Nobody triggers anything: the queue runs the job every minute.
  await expect
    .poll(async () => (await mine()).length, { timeout: 240_000, intervals: [5000] })
    .toBe(1);
  expect(
    (await (await account.api.get(`/api/tasks/${task.id}/reminders`)).json()) as unknown[],
  ).toMatchObject([{ status: "SENT" }]);
  // That later runs add nothing is covered by apps/api/test/reminders.http.spec.ts.
});

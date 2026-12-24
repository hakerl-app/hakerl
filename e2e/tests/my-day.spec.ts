import { textsOf } from "../support/texts.js";
import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { expect, test } from "../support/fixtures.js";

// B1 in the interface: planning the day. The test account is shared by the tests of a worker,
// so every check goes by this test's own titles, never by "the whole list".

test("the day is planned from suggestions and notes, and ordered by hand (B1)", async ({
  page,
  account,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna" }).format(new Date());
  const created = await account.api.post("/api/projects", {
    data: { name: `Tagesplan ${tag}`, visibility: "PRIVATE" },
  });
  const { id: projectId } = (await created.json()) as { id: string };
  const addTask = async (title: string, extra: object = {}) =>
    (
      (await (
        await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title, ...extra } })
      ).json()) as { id: string }
    ).id;
  await addTask(`Heute fällig ${tag}`, { due: { date: today, time: null } });
  await addTask(`Überfällig ${tag}`, { due: { date: "2026-01-05", time: null } });
  const plain = await addTask(`Ohne Termin ${tag}`);

  await page.goto("/my-day");
  const main = page.getByRole("main");
  const list = main.getByRole("region", { name: "Heute", exact: true });
  const suggestions = main.getByRole("region", { name: "Vorschläge" });
  // Below the title: the day and how many tasks of "Heute" are open (V34).
  await expect(page.getByRole("banner").getByText(/ · \d+ offen$/)).toBeVisible();
  // Nothing gets on the list by itself: the tasks with a date are suggestions only.
  await expect(list.getByText(`Heute fällig ${tag}`)).toHaveCount(0);
  const dueToday = suggestions.getByRole("listitem").filter({ hasText: `Heute fällig ${tag}` });
  await expect(dueToday).toContainText(`Heute fällig · Tagesplan ${tag}`);
  await expect(
    suggestions.getByRole("listitem").filter({ hasText: `Überfällig ${tag}` }),
  ).toContainText("Überfällig · ");
  await expect(suggestions.getByText(`Ohne Termin ${tag}`)).toHaveCount(0);

  // Take both suggestions, then note a new task.
  await suggestions
    .getByRole("button", { name: `Zu „Mein Tag“ hinzufügen: Heute fällig ${tag}` })
    .click();
  await expect(list.getByRole("link", { name: new RegExp(`Heute fällig ${tag}`) })).toBeVisible();
  await expect(suggestions.getByText(`Heute fällig ${tag}`)).toHaveCount(0);
  await suggestions
    .getByRole("button", { name: `Zu „Mein Tag“ hinzufügen: Überfällig ${tag}` })
    .click();
  await expect(list.getByRole("link", { name: new RegExp(`Überfällig ${tag}`) })).toBeVisible();
  // The line at the top: no button next to it, Enter adds, and the line keeps the focus.
  // The small control in it says where the task goes: the inbox, unless chosen otherwise.
  // (On a phone the line stands at the bottom of the screen, above the bottom bar: V37.)
  const line = page.getByRole("textbox", { name: "Neue Aufgabe für heute" });
  await expect(page.getByRole("button", { name: "Aufgabe hinzufügen" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Wohin die neue Aufgabe kommt" })).toHaveText(
    "Meine Aufgaben",
  );
  await line.fill(`Notiz ${tag}`);
  await page.keyboard.press("Enter");
  const note = list.getByRole("listitem").filter({ hasText: `Notiz ${tag}` });
  await expect(note).toContainText("Meine Aufgaben");
  await expect(line).toBeFocused();
  await expect(line).toHaveValue("");

  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(0);

  /** This test's rows in the order they stand in. */
  const mine = async () =>
    (await textsOf(list.getByRole("listitem")))
      .filter((text) => text.includes(tag))
      .map((text) => (/^(Heute fällig|Überfällig|Notiz)/.exec(text) ?? [""])[0]);
  expect(await mine()).toEqual(["Heute fällig", "Überfällig", "Notiz"]);

  if (testInfo.project.name === "phone") {
    // On a phone (V54) the row has no handle: "Nach oben" in its menu moves it without
    // dragging, and a long press on the row itself drags it.
    for (let step = 0; step < 2; step += 1) {
      await list.getByRole("button", { name: `Menü der Aufgabe: Notiz ${tag}` }).click();
      await page.getByRole("menu").getByRole("menuitem", { name: "Nach oben" }).click();
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
    await expect.poll(mine).toEqual(["Notiz", "Heute fällig", "Überfällig"]);
    await page.reload();
    await expect(list.getByRole("link", { name: new RegExp(`Notiz ${tag}`) })).toBeVisible();
    expect(await mine()).toEqual(["Notiz", "Heute fällig", "Überfällig"]);
    const from = await list.getByText(`Notiz ${tag}`).boundingBox();
    const to = await list.getByText(`Überfällig ${tag}`).boundingBox();
    if (!from || !to) throw new Error("Rows are not on the page");
    await page.mouse.move(from.x + 8, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 8, from.y + from.height / 2 + 12, { steps: 3 });
    await page.mouse.move(to.x + 8, to.y + to.height / 2 + 4, { steps: 12 });
    await page.mouse.up();
    await expect.poll(mine).toEqual(["Heute fällig", "Überfällig", "Notiz"]);
  } else {
    // By keyboard: pick the note up, move it two rows up, drop it.
    // Every step is spoken for screen readers; the test waits for each announcement.
    const handle = list.getByRole("button", { name: `Verschieben: Notiz ${tag}` });
    const spoken = page.getByRole("status").filter({ hasText: `Notiz ${tag}` });
    const place = async () =>
      Number(/Stelle (\d+) von/.exec((await spoken.textContent()) ?? "")?.[1]);
    await pickUp(page, handle);
    await expect(spoken).toContainText(/aufgenommen|steht an Stelle/);
    const start = await place();
    await page.keyboard.press("ArrowUp");
    await expect.poll(place).toBe(start - 1);
    await page.keyboard.press("ArrowUp");
    await expect.poll(place).toBe(start - 2);
    await page.keyboard.press("Space");
    await expect(spoken).toContainText(`abgelegt an Stelle ${String(start - 2)} von`);
    await expect.poll(mine).toEqual(["Notiz", "Heute fällig", "Überfällig"]);
    // The order is stored: it is the same after loading the page again.
    await page.reload();
    await expect(list.getByRole("link", { name: new RegExp(`Notiz ${tag}`) })).toBeVisible();
    expect(await mine()).toEqual(["Notiz", "Heute fällig", "Überfällig"]);

    // By mouse or finger: drag the first row below the last one.
    const grip = list.getByRole("button", { name: `Verschieben: Notiz ${tag}` });
    const target = list.getByRole("button", { name: `Verschieben: Überfällig ${tag}` });
    const from = await grip.boundingBox();
    const to = await target.boundingBox();
    if (!from || !to) throw new Error("Handles are not on the page");
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 12, { steps: 3 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 + 4, { steps: 12 });
    await page.mouse.up();
    await expect.poll(mine).toEqual(["Heute fällig", "Überfällig", "Notiz"]);
  }

  // Checking off keeps the task on the page for the rest of the day: it moves to the group
  // "Heute erledigt" (V34), and the focus goes with its check.
  await list.getByRole("checkbox", { name: `Erledigt: Heute fällig ${tag}` }).click();
  const doneToday = main.getByRole("region", { name: "Heute erledigt" });
  const box = doneToday.getByRole("checkbox", { name: `Erledigt: Heute fällig ${tag}` });
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  await expect(
    doneToday.getByRole("link", { name: new RegExp(`Heute fällig ${tag}`) }),
  ).toHaveClass(/line-through/);
  await expect(list.getByText(`Heute fällig ${tag}`)).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // Off the list again; the task itself stays where it was. On a phone the way is in the
  // menu of the row (V54).
  if (testInfo.project.name === "phone") {
    await list.getByRole("button", { name: `Menü der Aufgabe: Überfällig ${tag}` }).click();
    await page
      .getByRole("menu")
      .getByRole("menuitem", { name: "Aus „Mein Tag“ entfernen" })
      .click();
  } else {
    await list.getByRole("button", { name: `Aus „Mein Tag“ entfernen: Überfällig ${tag}` }).click();
  }
  await expect(list.getByText(`Überfällig ${tag}`)).toHaveCount(0);
  await expect(
    suggestions.getByRole("listitem").filter({ hasText: `Überfällig ${tag}` }),
  ).toBeVisible();

  // From the task view: plan a task that was never suggested, and take it off again.
  await page.goto(`/tasks/${plain}`);
  const toggle = page.getByRole("button", { name: "Zu „Mein Tag“ hinzufügen" });
  await toggle.click();
  const planned = page.getByRole("button", { name: "In „Mein Tag“" });
  await expect(planned).toHaveAttribute("aria-pressed", "true");
  await expectNoAccessibilityViolations(page);
  await page.goto("/my-day");
  await expect(list.getByRole("link", { name: new RegExp(`Ohne Termin ${tag}`) })).toBeVisible();
  await page.goto(`/tasks/${plain}`);
  await page.getByRole("button", { name: "In „Mein Tag“" }).click();
  await expect(page.getByRole("button", { name: "Zu „Mein Tag“ hinzufügen" })).toBeVisible();
});

test("own tasks: typed, added with the button, offered for today (V71)", async ({
  page,
}, testInfo) => {
  const title = `Reifen wechseln ${testInfo.project.name}-${Date.now()}`;
  await page.goto("/inbox");
  // The page says in one word whose tasks these are.
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Neue Aufgabe", exact: true });
  const add = page.locator("[data-quick-field]").getByRole("button", { name: "Anlegen" });
  await expect(add).toHaveCount(0);
  await field.fill(title);
  await add.click();
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: title })).toHaveCount(
    1,
  );
  // The field stays, empty and with the focus, for the next one.
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();

  // "Mein Tag" says how it works and offers the new task, though it has no date.
  await page.goto("/my-day");
  await expect(page.getByText(/^Dein Plan für heute\./)).toBeVisible();
  const offered = page
    .getByRole("region", { name: "Vorschläge" })
    .getByRole("listitem")
    .filter({ hasText: title });
  await expect(offered).toContainText("Ohne Termin");
  await offered.getByRole("button", { name: `Zu „Mein Tag“ hinzufügen: ${title}` }).click();
  const today = page.getByRole("region", { name: "Heute", exact: true });
  await expect(today.getByRole("listitem").filter({ hasText: title })).toHaveCount(1);
  await expect(offered).toHaveCount(0);

  // What is typed here is planned for today and stands in "Meine Aufgaben" as well.
  const typed = `Milch kaufen ${testInfo.project.name}-${Date.now()}`;
  await page.getByRole("textbox", { name: "Neue Aufgabe für heute" }).fill(typed);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBe(0);
  await page.locator("[data-quick-field]").getByRole("button", { name: "Anlegen" }).click();
  await expect(today.getByRole("listitem").filter({ hasText: typed })).toHaveCount(1);
  await page.goto("/inbox");
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: typed })).toHaveCount(
    1,
  );
});

test("the day is planned by the hour, by dragging and with the clock (B14)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Stundenplan ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const ids: string[] = [];
  for (const title of ["Angebot", "Rückruf"]) {
    const response = await account.api.post(`/api/projects/${projectId}/tasks`, {
      data: { title: `${title} ${tag}` },
    });
    const { id } = (await response.json()) as { id: string };
    ids.push(id);
    await account.api.post("/api/my-day", { data: { taskId: id } });
  }
  const times = async () => {
    const info = (await (await account.api.get("/api/my-day")).json()) as {
      schedule: { taskId: string; start: number; minutes: number }[];
    };
    return ids.map((id) => {
      const entry = info.schedule.find((line) => line.taskId === id);
      return entry ? [entry.start, entry.minutes] : null;
    });
  };

  await page.goto("/my-day");
  const main = page.getByRole("main");
  await main.getByRole("radio", { name: "Stundenplan" }).check();
  const untimed = main.getByRole("region", { name: /^Ohne Uhrzeit/ });
  const day = main.getByRole("list", { name: "Heute geplant" });

  // With the clock: start and length.
  await untimed.getByRole("button", { name: `Uhrzeit wählen: Rückruf ${tag}` }).click();
  const dialog = page.getByRole("dialog", { name: "Uhrzeit wählen" });
  await dialog.getByRole("combobox", { name: "Beginn" }).click();
  await page.getByRole("option", { name: "10:00", exact: true }).click();
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    day.getByRole("link", { name: new RegExp(`Rückruf ${tag}.*10:00–10:30`) }),
  ).toBeVisible();
  expect(await times()).toEqual([null, [600, 30]]);

  if (!phone) {
    // By mouse: onto the same time. The two stand side by side.
    const hours = main.getByRole("region", { name: "Stunden des Tages" });
    const row = untimed.getByText(`Angebot ${tag}`);
    const target = day.locator(`[data-block="${ids[1]}"]`);
    // The hours open at the time of day it is: early in the morning 10:00 is further down.
    await target.evaluate((element) => {
      element.scrollIntoView({ block: "center" });
    });
    await row.scrollIntoViewIfNeeded();
    await expect(target).toBeInViewport({ ratio: 1 });
    const block = await target.boundingBox();
    const from = await row.locator("xpath=ancestor::*[@data-held]").boundingBox();
    if (!block || !from) throw new Error("Row or block is not on the page");
    // Picked up at its middle, the top of the row is what counts.
    const grab = from.height / 2;
    await page.mouse.move(from.x + 30, from.y + grab);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + grab + 10, { steps: 4 });
    await page.mouse.move(block.x + 60, block.y + grab, { steps: 12 });
    await expect(hours.getByText("10:00–10:30")).toHaveCount(2);
    await page.mouse.up();
    await expect.poll(times).toEqual([
      [600, 30],
      [600, 30],
    ]);
    const boxes = await Promise.all(
      ids.map((id) => day.locator(`[data-block="${id}"]`).boundingBox()),
    );
    expect(boxes[0]?.y).toBeCloseTo(boxes[1]?.y ?? -1, 0);
    expect(boxes[0]?.width).toBeCloseTo(boxes[1]?.width ?? -1, 0);
    expect(Math.abs((boxes[0]?.x ?? 0) - (boxes[1]?.x ?? 0))).toBeGreaterThan(100);
  }

  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await expectNoAccessibilityViolations(page);

  // The choice of the view stays; the list shows the same tasks in their order.
  await page.reload();
  await expect(main.getByRole("radio", { name: "Stundenplan" })).toBeChecked();
  await main.getByRole("radio", { name: "Liste" }).check();
  await expect(main.getByRole("region", { name: "Heute", exact: true })).toContainText(
    `Rückruf ${tag}`,
  );
});

test("the line for today names the whole list a new task goes to (V78)", async ({ page }, info) => {
  await page.goto("/my-day");
  const target = page.getByRole("main").or(page.locator("[data-dock]")).getByRole("combobox", {
    name: "Wohin die neue Aufgabe kommt",
  });
  const widths = info.project.name === "phone" ? [430, 390, 360] : [1280];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    const name = target.getByText("Meine Aufgaben");
    await expect(name).toBeVisible();
    // Parts of a pixel count: the browser cuts a text that misses only one of them.
    const missing = await name.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().width - element.getBoundingClientRect().width;
    });
    expect(missing, `at ${String(width)}px`).toBeLessThanOrEqual(0);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  }
});

import type { Locator, Page } from "@playwright/test";

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, MEMBER, test } from "../support/fixtures.js";
import { taskPanel } from "../support/task.js";

// U5, U13 and U7 of findings: the board uses the width, the handle of a card takes
// no column of its own, and the whole card opens the task.

/** Signs Max in, who edits the example project, and opens it. */
async function openExample(page: Page, phone: boolean) {
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(MEMBER.email);
  await page.getByLabel("Passwort").fill(MEMBER.password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
  if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  await page
    .getByRole("navigation", { name: "Hauptmenü" })
    .getByRole("link", { name: "Kunden-Onboarding" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Kunden-Onboarding" })).toBeVisible();
}
const box = async (selector: Locator) => {
  const found = await selector.boundingBox();
  expect(found).not.toBeNull();
  return found ?? { x: 0, y: 0, width: 0, height: 0 };
};

test("the columns share the width: four fit at 1366 and 1440 px without scrolling (U5)", async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "widths of a desktop window");
  for (const size of [
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
  ]) {
    const context = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      storageState: { cookies: [], origins: [] },
      viewport: size,
    });
    const page = await context.newPage();
    await openExample(page, false);
    const board = page.getByRole("group", { name: "Board" });
    const columns = board.getByRole("region");
    await expect(columns).toHaveCount(4);

    const widths: number[] = [];
    for (const column of await columns.all()) {
      const { x, width } = await box(column);
      // Fully in the picture.
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(size.width);
      widths.push(Math.round(width));
    }
    // All the same, between the least and the greatest width.
    expect(new Set(widths).size).toBe(1);
    expect(widths[0]).toBeGreaterThanOrEqual(248);
    expect(widths[0]).toBeLessThanOrEqual(360);
    // Neither the board nor the page scrolls sideways.
    expect(await board.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
      0,
    );
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    // No line above the board and no column outside the picture (V27): "Neue Spalte"
    // stands in the header, next to the filter.
    await expect(
      page.getByRole("banner").getByRole("button", { name: "Neue Spalte" }),
    ).toBeInViewport();
    const menus = board.getByRole("button", { name: /^Menü der Spalte / });
    await expect(menus).toHaveCount(4);
    for (const menu of await menus.all()) await expect(menu).toBeInViewport();
    // The columns have no box (V27): no area, no frame and no padding of their own, so the
    // cards of a column begin at its left edge.
    for (const column of await columns.all()) {
      expect(
        await column.evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.backgroundColor, style.borderTopWidth, style.paddingLeft];
        }),
      ).toEqual(["rgba(0, 0, 0, 0)", "0px", "0px"]);
    }
    // The done column carries a sign next to its name, not a chip with words.
    await expect(board.getByRole("img", { name: "Erledigt-Spalte" })).toHaveCount(1);
    await expect(board.getByText("Erledigt-Spalte")).toHaveCount(0);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    await context.close();
  }
});

test("six columns: the board scrolls sideways, the page does not (U5)", async ({
  page,
  account,
}, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Sechs ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const { id } = (await created.json()) as { id: string };
  // A new project starts with three columns (U6); three more make six.
  for (const name of ["Vier", "Fünf", "Sechs"]) {
    await account.api.post(`/api/projects/${id}/columns`, { data: { name } });
  }
  await page.goto(`/projects/${id}`);
  const board = page.getByRole("group", { name: "Board" });
  await expect(board.getByRole("region")).toHaveCount(6);
  expect(await board.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  const first = await box(board.getByRole("region").first());
  if (testInfo.project.name === "phone") {
    // On a phone one column is in sight, as wide as the screen (V35); the rest is swiped.
    expect(Math.round(first.width)).toBe((page.viewportSize()?.width ?? 0) - 32);
  } else {
    // No column gets narrower than the least width.
    expect(Math.round(first.width)).toBe(248);
  }
});

test("the handle takes no column: the initials stand at the inner edge of the card (U13)", async ({
  browser,
  baseURL,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
    ...(phone ? {} : { viewport: { width: 1440, height: 900 } }),
  });
  const page = await context.newPage();
  await openExample(page, phone);
  const board = page.getByRole("group", { name: "Board" });
  const card = board.getByRole("listitem").filter({
    has: page.getByRole("article", { name: "Firewall-Regelwerk prüfen" }),
  });
  const cardBox = await box(card);
  const initials = await box(card.getByTitle("Anna Kern"));
  // 12 px of padding and the border of 1 px lie between the initials and the edge.
  expect(Math.round(cardBox.x + cardBox.width - (initials.x + initials.width))).toBe(13);

  // One left edge (V29): title, first label and due date begin at the same place, right of
  // the round check.
  const title = await box(card.getByRole("link", { name: "Firewall-Regelwerk prüfen" }));
  const chip = await box(card.locator("[data-label-chip]").first());
  const due = await box(card.locator("[data-card-footer] > *").first());
  expect(Math.abs(chip.x - title.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(due.x - title.x)).toBeLessThanOrEqual(0.5);
  const round = card.locator("input[type='checkbox'] + span");
  const roundBox = await box(round);
  expect(Math.round(roundBox.width)).toBe(20);
  expect(Math.round(roundBox.height)).toBe(20);
  expect(roundBox.x + roundBox.width).toBeLessThan(title.x);
  expect(
    await round.evaluate((node) => parseFloat(getComputedStyle(node).borderRadius)),
  ).toBeGreaterThanOrEqual(10);
  // The title comes first, the labels stand below it.
  expect(chip.y).toBeGreaterThan(title.y);
  // A label is a neutral chip with a dot and its name.
  await expect(card.locator("[data-label-chip]").first()).toHaveText("Netzwerk");
  await expect(card.locator("[data-label-chip] [data-label-dot]").first()).toBeVisible();

  // The handle for the keyboard sits left of "Schnell ändern" (V68), 44 px large.
  const handle = card.getByRole("button", { name: "Karte verschieben: Firewall-Regelwerk prüfen" });
  const handleBox = await box(handle);
  expect(Math.round(handleBox.width)).toBeGreaterThanOrEqual(44);
  expect(Math.round(handleBox.height)).toBeGreaterThanOrEqual(44);
  const quick = card.getByRole("button", { name: /^Schnell ändern/ });
  const quickBox = await box(quick);
  expect(Math.round(cardBox.x + cardBox.width - (quickBox.x + quickBox.width))).toBeLessThanOrEqual(
    5,
  );
  expect(handleBox.x).toBeLessThan(quickBox.x);
  expect(Math.round(handleBox.y - cardBox.y)).toBeLessThanOrEqual(1);
  // There is no handle to see (V27): it shows only while the keyboard is on it.
  await expect(handle).toHaveCSS("opacity", "0");
  await page.keyboard.press("Tab");
  await handle.focus();
  await expect(handle).toHaveCSS("opacity", "1");
  await handle.blur();
  await expect(handle).toHaveCSS("opacity", "0");
  // The mouse reaches through it: a click in that corner opens the task like anywhere else.
  await page.mouse.click(quickBox.x - 6, cardBox.y + 5);
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await context.close();
});

test("a title of two lines begins in line with the check and keeps its distance to the labels (V29)", async ({
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "needs a column narrow enough for two lines");
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1366, height: 768 },
  });
  const page = await context.newPage();
  await openExample(page, false);
  const card = page
    .getByRole("group", { name: "Board" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("article", { name: "WLAN-Ausleuchtung im Lager" }) });
  // Where the lines of the title stand, not the area to hit around them.
  const lines = await card
    .getByRole("link", { name: "WLAN-Ausleuchtung im Lager" })
    .evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].map((line) => ({ top: line.top, bottom: line.bottom }));
    });
  expect(lines.length).toBeGreaterThanOrEqual(2);
  const round = await box(card.locator("input[type='checkbox'] + span"));
  const first = lines[0] ?? { top: 0, bottom: 0 };
  // The middle of the first line is the middle of the check.
  expect(
    Math.abs((first.top + first.bottom) / 2 - (round.y + round.height / 2)),
  ).toBeLessThanOrEqual(1.5);
  // 8 px between the last line of the title and the labels, as between labels and footer.
  const chip = await box(card.locator("[data-label-chip]").first());
  const last = lines.at(-1) ?? first;
  expect(chip.y - last.bottom).toBeGreaterThanOrEqual(6);
  await context.close();
});

test("a click anywhere on a card opens its task, also in the footer (U7)", async ({
  browser,
  baseURL,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await openExample(page, phone);
  const board = page.getByRole("group", { name: "Board" });
  const article = board.getByRole("article", { name: "Firewall-Regelwerk prüfen" });
  // The progress of the checklist stands in the footer of the card. The click goes to that
  // spot, as a person's would; what receives it is the card.
  const spot = async (text: string) => {
    const place = await box(article.getByText(text, { exact: true }));
    return [place.x + place.width / 2, place.y + place.height / 2] as const;
  };
  await page.mouse.click(...(await spot("2/5")));
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await expect(taskPanel(page, "Firewall-Regelwerk prüfen")).toBeVisible();

  // The label chip above the title opens it as well; the title stays a link for the keyboard.
  await page.goBack();
  await expect(board.getByRole("article").first()).toBeVisible();
  await page.mouse.click(...(await spot("Netzwerk")));
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await page.goBack();
  const link = article.getByRole("link", { name: "Firewall-Regelwerk prüfen" });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tasks\/[0-9a-f-]{36}$/);
  await context.close();
});

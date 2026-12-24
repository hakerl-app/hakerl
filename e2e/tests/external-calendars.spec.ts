import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { AI_STAND_IN, expect, test } from "../support/fixtures.js";
import { freshAccount } from "../support/fresh-account.js";

// Calendars of other programs (F8). The API of the tests answers for example.com itself
// (DELIVERY_STUB): "Kundentermin" from 13:00 to 14:00 and "Messewoche" the whole day.

test("a calendar is connected, stands in the schedule and is removed (F8)", async ({
  browser,
  baseURL,
}) => {
  test.skip(!AI_STAND_IN, "reads a calendar: needs the stand-in, which a running system has not");
  const { context, page } = await freshAccount(browser, baseURL ?? "");
  await page.goto("/settings/work");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Kalender verbinden" }).click();
  const dialog = page.getByRole("dialog", { name: "Kalender verbinden" });
  await dialog.getByLabel("Name").fill("Büro");

  // An address in the own network is refused, and nothing is kept.
  await dialog.getByLabel("iCal-Adresse").fill("https://192.168.1.20/kalender.ics");
  await dialog.getByRole("button", { name: "Verbinden" }).click();
  await expect(dialog.getByText(/Diese Adresse ist nicht erlaubt/)).toBeVisible();

  await dialog.getByLabel("iCal-Adresse").fill("webcal://example.com/k9x2m7/kalender.ics");
  await dialog.getByRole("button", { name: "Verbinden" }).click();
  await expect(dialog).toHaveCount(0);
  const row = main.getByRole("listitem").filter({ hasText: "Büro" });
  await expect(row).toContainText("example.com");
  await expect(main).not.toContainText("k9x2m7");
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  await page.goto("/my-day");
  await main.getByRole("radio", { name: "Stundenplan" }).check();
  await expect(main.getByRole("list", { name: "Ganztägig" })).toContainText("Messewoche");
  const event = main
    .getByRole("list", { name: "Heute geplant" })
    .getByRole("listitem")
    .filter({ hasText: "Kundentermin" });
  await expect(event).toContainText("13:00–14:00");
  await expect(event).toContainText("Büro");
  // Only to look at: nothing in it to press.
  await expect(event.getByRole("button")).toHaveCount(0);
  await expect(event.getByRole("link")).toHaveCount(0);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await expectNoAccessibilityViolations(page);

  await page.goto("/settings/work");
  await main.getByRole("button", { name: "Entfernen: Büro" }).click();
  await main.getByRole("button", { name: "Wirklich entfernen" }).click();
  await expect(row).toHaveCount(0);
  await context.close();
});

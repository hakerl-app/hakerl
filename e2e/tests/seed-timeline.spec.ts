import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";

// V61: the example data of `pnpm seed` fill the timeline of "Kunden-Onboarding": bars over
// several days, a line from a predecessor to the task that waits for it, and a diamond. The
// dates are relative to today; near the end of a month some lie in the next one, so both months
// are looked at.

test.use({ storageState: { cookies: [], origins: [] } });

/** "2026-12" for today in Vienna (the time zone of the example data), and the month after. */
function months(): [string, string] {
  const [year = "2026", month = "01"] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Vienna",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .split("-");
  const next = new Date(Date.UTC(Number(year), Number(month), 1));
  return [
    `${year}-${month}`,
    `${String(next.getUTCFullYear())}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`,
  ];
}

test("the example project shows bars, a line and a diamond on the timeline (V61)", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the same data; once is enough");
  expect(
    (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
  ).toBe(200);
  const projects = (await (await page.request.get("/api/projects")).json()) as {
    id: string;
    name: string;
  }[];
  const demo = projects.find((project) => project.name === "Kunden-Onboarding");
  expect(demo).toBeDefined();

  const bars = new Set<string>();
  let lines = 0;
  let diamonds = 0;
  for (const month of months()) {
    await page.goto(`/projects/${demo?.id ?? ""}?ansicht=kalender&zeitleiste=${month}`);
    await expect(page).toHaveURL(new RegExp(`[?&]zeitleiste=${month}`));
    await expect(page.getByRole("link", { name: /^Firewall-Regelwerk prüfen/ })).toBeVisible();
    // Bars over several days only (a day is 24 px): without a start a task is a bar of one
    // day, as the example data had before.
    for (const id of await page.locator("[data-bar]").evaluateAll((all) =>
      all.flatMap((element) => {
        const box = element.getBoundingClientRect().width > 0 ? element : element.parentElement;
        const width = box?.getBoundingClientRect().width ?? 0;
        return width > 40 ? [element.getAttribute("data-bar") ?? ""] : [];
      }),
    )) {
      bars.add(id);
    }
    lines += await page.locator("[data-line]").count();
    // The diamond among the bars, not the mark in the column of the titles.
    diamonds += await page
      .locator('div[aria-hidden="true"].relative.shrink-0 svg.lucide-diamond')
      .count();
  }
  expect(bars.size).toBeGreaterThanOrEqual(4);
  expect(lines).toBeGreaterThanOrEqual(1);
  expect(diamonds).toBeGreaterThanOrEqual(1);
});

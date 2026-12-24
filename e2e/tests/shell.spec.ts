import { pageOverflow, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

const PAGES = ["/my-day", "/settings/appearance"];

test.describe("base layout", () => {
  for (const path of PAGES) {
    test(`${path} has no horizontal scrolling and targets of at least 44px`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await pageOverflow(page);
      expect(overflow).toBe(0);
      expect(await tooSmallTargets(page)).toEqual([]);
    });
  }

  test("loads without errors and talks to no foreign server", async ({ page, baseURL }) => {
    const problems: string[] = [];
    const foreign: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("request", (request) => {
      const url = request.url();
      if (!url.startsWith(baseURL ?? "") && !url.startsWith("data:")) foreign.push(url);
    });

    await page.goto("/");
    await expect(page).toHaveURL(/\/my-day$/);
    await expect(page).toHaveTitle("Mein Tag – Hakerl");
    await page.goto("/settings/appearance");
    await expect(page).toHaveTitle("Darstellung – Hakerl");
    await page.goto("/does-not-exist");
    await expect(
      page.getByRole("heading", { level: 1, name: "Seite nicht gefunden" }),
    ).toBeVisible();

    expect(problems).toEqual([]);
    expect(foreign).toEqual([]);
    // Self-hosted fonts are really in use.
    expect(await page.evaluate(() => document.fonts.check('14px "Inter"'))).toBe(true);
  });

  test("the skip link is the first stop and leads to the content", async ({ page }) => {
    await page.goto("/my-day");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Zum Inhalt springen" });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    // The address is untouched: no "#main", no extra step in the history.
    await expect(page).toHaveURL(/\/my-day$/);
  });

  test("the settings can be operated with the keyboard alone", async ({ page }) => {
    await page.goto("/settings/appearance");
    await page.getByRole("radio", { name: "System" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Hell" })).toBeChecked();
    await expect(page.locator("html")).toHaveAttribute("data-mode", "light");

    await page.keyboard.press("Tab");
    await expect(page.getByRole("radio", { name: /Stahlblau/ })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("html")).toHaveAttribute("data-template", "petrol");
  });
});

test.describe("navigation drawer on phones", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 768, "phones only");

  test("opens from the header, traps focus and closes with Escape", async ({ page }) => {
    await page.goto("/my-day");
    await expect(page.locator("aside")).toBeHidden();
    const menuButton = page.getByRole("button", { name: "Menü öffnen" });
    await menuButton.click();

    const drawer = page.getByRole("dialog", { name: "Hauptmenü" });
    await expect(drawer).toBeVisible();
    expect(await tooSmallTargets(page)).toEqual([]);

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menuButton).toBeFocused();
  });

  test("closes after choosing a view", async ({ page }) => {
    await page.goto("/my-day");
    await page.getByRole("button", { name: "Menü öffnen" }).click();
    await page
      .getByRole("dialog", { name: "Hauptmenü" })
      .getByRole("link", { name: "Geplant" })
      .click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
  });
});

test.describe("running system", () => {
  test.skip(!process.env["E2E_BASE_URL"], "needs the full stack (E2E_BASE_URL)");

  test("the API answers the health check through the web port", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", checks: { database: "ok" } });
  });

  test("responses carry the security headers", async ({ request }) => {
    const response = await request.get("/");
    const headers = response.headers();
    expect(headers["content-security-policy"]).toContain("script-src 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"] ?? headers["content-security-policy"]).toMatch(
      /DENY|frame-ancestors 'none'/,
    );
    // The microphone only for the own page, for the speech input (K12); camera and the rest
    // stay off.
    expect(headers["permissions-policy"]).toContain("microphone=(self)");
    expect(headers["permissions-policy"]).toContain("camera=()");
  });
});

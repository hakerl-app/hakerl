import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";

// Updates from the app (I10) in the browser. The service on the host is played by answers for
// /api/system/update; scripts/updater.sh itself is tried with Docker (docs/ENTWICKLUNG.md).
// On desktop and phone, light and dark: contrast, targets of 44 px, nothing beyond the edge.

const NOTES = [
  "## 9.9.0 – 24. Dezember 2026",
  "",
  "### Neu",
  "",
  ...Array.from({ length: 14 }, (_, n) => `- Punkt ${String(n + 1)} mit \`docs/UPDATE.md\` darin`),
].join("\n");

for (const scheme of ["light", "dark"] as const) {
  test(`an admin updates Hakerl with one button (I10, ${scheme})`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      colorScheme: scheme,
      extraHTTPHeaders: CSRF,
      storageState: { cookies: [], origins: [] },
      // It would send the requests itself, past the answers below (WebKit).
      serviceWorkers: "block",
    });
    expect((await context.request.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
    const page = await context.newPage();
    const { version } = (await (await context.request.get("/api/system")).json()) as {
      version: string;
    };
    let info: Record<string, unknown> = {
      configured: true,
      version,
      available: "9.9.0",
      changelog: NOTES,
      checkedAt: "2026-12-24T05:40:00Z",
      state: "idle",
      step: null,
      error: null,
      from: null,
      to: null,
      finishedAt: null,
    };
    const sent: unknown[] = [];
    await page.route("**/api/system/update", async (route) => {
      if (route.request().method() === "POST") {
        sent.push(route.request().postDataJSON());
        info = { ...info, state: "running", step: "build", from: version, to: "9.9.0" };
      }
      await route.fulfill({ json: info });
    });
    const check = async () => {
      await page.mouse.move(0, 0);
      await atRest(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    };

    await page.goto("/settings/system");
    const part = page.getByRole("region", { name: "Version", exact: true });
    await expect(part.getByText("9.9.0 ist da")).toBeVisible();
    await check();
    await part.getByRole("button", { name: "Auf 9.9.0 aktualisieren" }).click();
    await part.getByLabel("Aktuelles Passwort").fill("ein-passwort");
    await check();
    await part.getByRole("button", { name: "Jetzt aktualisieren" }).click();
    await expect(part.getByText("Update läuft: Neue Version bauen")).toBeVisible();
    expect(sent).toEqual([{ version: "9.9.0", password: "ein-passwort" }]);
    // The turning sign of the running step keeps the page from ever being at rest.
    await expectNoAccessibilityViolations(page);
    info = { ...info, state: "failed", error: "ROLLED_BACK", step: null };
    await expect(part.getByRole("alert").first()).toContainText("Hakerl läuft wieder mit");
    await check();
    await context.close();
  });
}

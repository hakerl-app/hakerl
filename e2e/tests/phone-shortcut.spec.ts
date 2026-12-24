import { allowClipboard } from "../support/clipboard.js";
import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, test } from "../support/fixtures.js";

// A shortcut on an iPhone (H3, plan step 16, docs/HANDY.md): Einstellungen →
// Sicherheit shows how and the address to copy; one call with a token that may write puts a
// task into the own inbox. On desktop and phone, light and dark.

for (const scheme of ["light", "dark"] as const) {
  test(`a shortcut with a token puts a task into the inbox (H3, ${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/settings/security");
    const section = page.getByRole("region", { name: "Kurzbefehl fürs Handy" });
    const address = new URL("/api/inbox/tasks", page.url()).href;
    await expect(section.locator("code")).toHaveText(address);
    await allowClipboard(page);
    await section.getByRole("button", { name: "Kopieren: Adresse" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    if (testInfo.project.name === "phone") {
      // The address breaks into lines at the narrowest width, nothing goes beyond the edge.
      await page.setViewportSize({ width: 320, height: 700 });
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    }

    // The token of the shortcut, made as the settings page makes it.
    const made = await account.api.post("/api/auth/tokens", {
      headers: CSRF,
      data: {
        name: `iPhone ${testInfo.project.name} ${scheme}`,
        readOnly: false,
        password: account.password,
      },
    });
    expect(made.status()).toBe(201);
    const { token } = (await made.json()) as { token: string };
    // The call of the shortcut: no cookie, only the token, JSON with the shared text.
    const shortcut = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    });
    const title = `Zahnarzt ${testInfo.project.name} ${scheme} ${String(Date.now())}`;
    const answer = await shortcut.post("/api/inbox/tasks", {
      data: { text: `morgen 9 Uhr ${title} !hoch`, parse: true },
    });
    expect(answer.status()).toBe(201);
    expect(await answer.json()).toMatchObject({ title, priority: "HIGH", assignees: [] });
    await shortcut.dispose();

    await page.setViewportSize(testInfo.project.use.viewport ?? { width: 1280, height: 800 });
    await page.goto("/inbox");
    await expect(page.getByText(title)).toBeVisible();
  });
}

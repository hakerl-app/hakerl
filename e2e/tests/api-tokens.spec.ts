import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// Access tokens (F5) in the browser: Einstellungen → Sicherheit → Zugriffstokens. A token is
// made with the password, shown once, used by a script for what the user sees and nothing
// else, and revoked. On desktop and phone, light and dark: nothing beyond the edge, targets of
// 44 px and contrast (axe); light on desktop also the looks of the building blocks (V53).

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`an access token is made, used by a script and revoked (F5, ${scheme})`, async ({
    page,
    account,
    playwright,
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };
    const name = `Skript ${testInfo.project.name} ${scheme}`;

    await page.goto("/settings/security");
    const section = page.getByRole("region", { name: "Zugriffstokens" });
    await section.getByRole("button", { name: "Token anlegen" }).click();
    const form = section.getByRole("form", { name: "Token anlegen" });
    await expect(form.getByRole("textbox", { name: "Name" })).toBeFocused();
    // Not yet filled in: "Anlegen" is switched off, in the one look of such buttons.
    await expect(form.getByRole("button", { name: "Anlegen" })).toBeDisabled();
    await check("Neues Zugriffstoken");

    await form.getByRole("textbox", { name: "Name" }).fill(name);
    await form.getByRole("radio", { name: /^Nur lesen/ }).check();
    await choose(form.getByRole("combobox", { name: "Gültig für" }), "30 Tage");
    await form.getByLabel("Aktuelles Passwort").fill(account.password);
    await form.getByRole("button", { name: "Anlegen" }).click();

    const shown = section.getByRole("region", { name: `Dein Token „${name}“` });
    await expect(shown.getByRole("heading")).toBeFocused();
    const secret = (await shown.locator("code").textContent()) ?? "";
    expect(secret).toMatch(/^hakerl_pat_[A-Za-z0-9_-]{43}$/);
    await check("Zugriffstoken einmal sichtbar");
    await shown.getByRole("button", { name: "Fertig" }).click();
    await expect(page.getByText(secret)).toHaveCount(0);
    const row = section.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("Nur lesen");
    await expect(row).toContainText(`Endet auf ${secret.slice(-4)}`);
    await expect(row).toContainText("Noch nie benutzt");
    await check("Liste der Zugriffstokens");

    // A script with the token, without the browser's cookie: it sees what the user sees, may
    // only read, and reaches nothing of the admins.
    const script = await playwright.request.newContext({
      ...(baseURL ? { baseURL } : {}),
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: { Authorization: `Bearer ${secret}` },
    });
    const own = (await (await account.api.get("/api/projects")).json()) as { id: string }[];
    const read = await script.get("/api/projects");
    expect(read.status()).toBe(200);
    const seen = (await read.json()) as { id: string }[];
    expect(seen.map((project) => project.id).sort()).toEqual(
      own.map((project) => project.id).sort(),
    );
    expect((await script.get("/api/auth/me")).status()).toBe(200);
    expect((await script.post("/api/projects", { data: { name: "x" } })).status()).toBe(403);
    expect((await script.get("/api/auth/sessions")).status()).toBe(403);
    expect((await script.get("/api/users")).status()).toBe(403);
    await page.reload();
    await expect(row).toContainText("Zuletzt benutzt:");

    await row.getByRole("button", { name: `Widerrufen: ${name}` }).click();
    await row.getByRole("button", { name: "Wirklich widerrufen" }).click();
    await expect(row).toHaveCount(0);
    expect((await script.get("/api/projects")).status()).toBe(401);
    await script.dispose();

    if (measure) checkInventory(all);
  });
}

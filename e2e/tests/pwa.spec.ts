import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// H1 in the browser: the app can be installed, and says so itself when the server is away.

const OFFLINE_FIREFOX = "Playwright cannot cut a service worker off from the net in Firefox.";

test("the app is installable: manifest, icons and a service worker (H1)", async ({ page }) => {
  await page.goto("/my-day");
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();

  // The page links the manifest; the manifest is served as one and names the app.
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  const answer = await page.request.get("/manifest.webmanifest");
  expect(answer.status()).toBe(200);
  expect(answer.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = (await answer.json()) as {
    name: string;
    display: string;
    start_url: string;
    icons: { src: string; sizes: string; type: string }[];
    shortcuts: { url: string }[];
    share_target: unknown;
  };
  expect(manifest.name).toBe("Hakerl");
  expect(manifest.display).toBe("standalone");
  expect(manifest.start_url).toBe("/");
  // The installed app is a target for "Teilen" on Android (H3).
  expect(manifest.share_target).toEqual({
    action: "/share",
    method: "POST",
    enctype: "application/x-www-form-urlencoded",
    params: { title: "title", text: "text", url: "url" },
  });

  // Every icon is there, as a picture.
  for (const icon of [...manifest.icons, { src: "/icons/apple-touch-icon.png" }]) {
    const file = await page.request.get(icon.src);
    expect(file.status()).toBe(200);
    expect(file.headers()["content-type"]).toBe("image/png");
  }
  // The shortcuts lead to pages of the app.
  for (const shortcut of manifest.shortcuts) {
    await page.goto(shortcut.url);
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Seite nicht gefunden");
  }

  // The service worker is registered and in charge of the page.
  const scope = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return { scope: registration.scope, state: registration.active?.state };
  });
  expect(new URL(scope.scope).pathname).toBe("/");
  expect(["activating", "activated"]).toContain(scope.state);
});

test("without a connection the app says so on a page of its own (H1)", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName === "firefox", OFFLINE_FIREFOX);
  await page.goto("/my-day");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // The worker has to control the page before it can answer for the server.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Keine Verbindung" })).toBeVisible();
  await expect(page).toHaveTitle("Keine Verbindung – Hakerl");
  const again = page.getByRole("link", { name: "Noch einmal versuchen" });
  await expect(again).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // Back on the net, the link opens the app again.
  await context.setOffline(false);
  await again.click();
  await expect(page.getByRole("heading", { level: 1, name: "Mein Tag" })).toBeVisible();
});

test("'Noch einmal versuchen' asks for the page that was wanted, not for the start page (H1)", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName === "firefox", OFFLINE_FIREFOX);
  await page.goto("/inbox");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Keine Verbindung" })).toBeVisible();
  // Still without a connection: trying again keeps the address that was asked for.
  await page.getByRole("link", { name: "Noch einmal versuchen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Keine Verbindung" })).toBeVisible();
  await expect(page).toHaveURL(/\/inbox$/);

  await context.setOffline(false);
  await page.getByRole("link", { name: "Noch einmal versuchen" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  await expect(page).toHaveURL(/\/inbox$/);
});

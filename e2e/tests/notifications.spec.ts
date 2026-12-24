import type { APIRequestContext } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, AI_STAND_IN, CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { layoutProblems } from "../support/layout.js";
import { closeTask, taskPanel } from "../support/task.js";

// D3 in the browser: what somebody else does reaches the bell of the person it concerns.
// Erika is signed in; Max acts through the API. The account is shared by the tests of a
// worker, so the checks go by this test's own titles and by differences of the counter.

test("the bell shows what others did, leads to the task and can be switched off per kind (D3)", async ({
  page,
  account,
  playwright,
  baseURL,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${Date.now()}`;
  const me = (await (await account.api.get("/api/auth/me")).json()) as { id: string };
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Glocke ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  await account.api.put(`/api/projects/${projectId}/shares`, {
    data: { users: [{ userId: maxId, role: "EDIT" }] },
  });
  const max: APIRequestContext = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  const unread = async () =>
    ((await (await account.api.get("/api/notifications/count")).json()) as { unread: number })
      .unread;
  const before = await unread();

  // Max makes Erika responsible for a task and names her in a comment on another one.
  const assigned = (await (
    await max.post(`/api/projects/${projectId}/tasks`, {
      data: { title: `Zugewiesen ${tag}`, assigneeIds: [me.id] },
    })
  ).json()) as { id: string };
  const other = (await (
    await max.post(`/api/projects/${projectId}/tasks`, { data: { title: `Erwähnt ${tag}` } })
  ).json()) as { id: string };
  expect(
    (
      await max.post(`/api/tasks/${other.id}/comments`, {
        data: { body: "@Erika Test bitte ansehen.", mentionIds: [me.id] },
      })
    ).status(),
  ).toBe(201);
  expect(await unread()).toBe(before + 2);

  // The bell counts them, in digits and in words.
  await page.goto("/my-day");
  const bell = page.getByRole("banner").getByRole("button", { name: /^Benachrichtigungen/ });
  await expect(bell).toHaveAccessibleName(`Benachrichtigungen, ${String(before + 2)} ungelesen`);
  // The number stands whole on the page: nothing cuts it or lies over it, and it keeps away
  // from the edge of the display (V78).
  const number = bell.locator("[data-unread]");
  await expect(number).toBeInViewport({ ratio: 1 });
  expect(
    await number.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const strip = document.querySelector("[data-page-edge]")?.getBoundingClientRect();
      return {
        below: box.top >= (strip?.bottom ?? 0),
        inside: innerWidth - box.right >= 4,
      };
    }),
  ).toEqual({ below: true, inside: true });
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The list: sentences, newest first, unread ones marked in words.
  await bell.click();
  const list = page.getByRole("dialog", { name: "Benachrichtigungen" });
  const row = (text: string) => list.getByRole("listitem").filter({ hasText: text });
  await expect(row(`Max Steiner hat dich in „Erwähnt ${tag}“ erwähnt`)).toContainText("ungelesen");
  await expect(row(`Max Steiner hat dir „Zugewiesen ${tag}“ zugewiesen`)).toContainText(
    "ungelesen",
  );
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  // Following a notification opens the task over the page and reads the notification.
  await row(`„Zugewiesen ${tag}“`).getByRole("link").click();
  await expect(list).toHaveCount(0);
  await expect(taskPanel(page, `Zugewiesen ${tag}`)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/tasks/${assigned.id}$`));
  await closeTask(page);
  await expect(page).toHaveURL(/\/my-day$/);
  await expect(bell).toHaveAccessibleName(`Benachrichtigungen, ${String(before + 1)} ungelesen`);

  // Escape closes the list and gives the focus back to the bell.
  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await expect(row(`„Zugewiesen ${tag}“`)).not.toContainText("ungelesen");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(bell).toBeFocused();

  // "Alle als gelesen markieren" empties the counter; the entries stay.
  await bell.click();
  // The head of the window: title, X and that button beside each other, never one over the
  // other, on every width of a phone (V79). What is unread carries a dot, too.
  await expect(list.locator("[data-unread-dot]").first()).toBeVisible();
  const size = page.viewportSize();
  for (const width of testInfo.project.name === "phone" ? [430, 390, 360] : [1280]) {
    await page.setViewportSize({ width, height: size?.height ?? 844 });
    await atRest(page);
    expect(await layoutProblems(page)).toEqual([]);
    expect(await tooSmallTargets(page)).toEqual([]);
  }
  if (size) await page.setViewportSize(size);
  await list.getByRole("button", { name: "Alle als gelesen markieren" }).click();
  await expect(row(`„Erwähnt ${tag}“`)).not.toContainText("ungelesen");
  await expect(bell).toHaveAccessibleName("Benachrichtigungen");
  expect(await unread()).toBe(0);

  // The switches: without "Zuweisung", the next assignment is not told.
  await list.getByRole("link", { name: "Einstellungen für Benachrichtigungen" }).click();
  await expect(page).toHaveURL(/\/settings\/notifications$/);
  // Exactly this name: "Zuweisung per E-Mail" stands below once a mail server is set up.
  const assignment = page.getByRole("switch", { name: "Zuweisung", exact: true });
  await expect(assignment).toBeChecked();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await assignment.click();
  await expect(assignment).not.toBeChecked();
  await expect
    .poll(
      async () =>
        (
          (await (await account.api.get("/api/notifications/settings")).json()) as {
            types: { ASSIGNED: { inApp: boolean } };
          }
        ).types.ASSIGNED.inApp,
    )
    .toBe(false);
  await max.post(`/api/projects/${projectId}/tasks`, {
    data: { title: `Leise ${tag}`, assigneeIds: [me.id] },
  });
  expect(await unread()).toBe(0);

  // Switched on again (the account is shared with other tests), it is told again.
  await assignment.click();
  await expect(assignment).toBeChecked();
  await expect
    .poll(
      async () =>
        (
          (await (await account.api.get("/api/notifications/settings")).json()) as {
            types: { ASSIGNED: { inApp: boolean } };
          }
        ).types.ASSIGNED.inApp,
    )
    .toBe(true);
  await max.post(`/api/projects/${projectId}/tasks`, {
    data: { title: `Wieder laut ${tag}`, assigneeIds: [me.id] },
  });
  expect(await unread()).toBe(1);
  await account.api.post("/api/notifications/read-all");
  await max.dispose();
});

// D4 in the browser: once the admin has set up a mail server, everybody chooses per kind
// whether it comes by e-mail, and whether at once or once a day. No mail leaves the test:
// the API runs with DELIVERY_STUB=1.
test("e-mail per kind and the daily mail are chosen and stay after reloading (D4)", async ({
  page,
  playwright,
  baseURL,
}) => {
  const admin = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  expect(
    (
      await admin.put("/api/system/app", { data: { publicUrl: "https://hakerl.example.at" } })
    ).status(),
  ).toBe(200);
  expect(
    (
      await admin.put("/api/system/mail", {
        data: {
          host: "mail.example.at",
          port: 587,
          security: "STARTTLS",
          user: null,
          fromName: "Hakerl",
          fromAddress: "hakerl@example.at",
        },
      })
    ).status(),
  ).toBe(200);
  await admin.dispose();

  await page.goto("/settings/notifications");
  const email = page.getByRole("group", { name: "E-Mail" });
  const mention = email.getByRole("switch", { name: "Erwähnung per E-Mail" });
  await expect(mention).not.toBeChecked();
  await expect(email.getByRole("radio", { name: "Sofort" })).toBeChecked();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  await mention.click();
  await expect(mention).toBeChecked();
  // A click, then waiting for the mark: the choice shows the new state a moment after the
  // click, which check() would take for a failure.
  await email.getByRole("radio", { name: "Täglich um 7 Uhr" }).click();
  await expect(email.getByRole("radio", { name: "Täglich um 7 Uhr" })).toBeChecked();
  // Saved: after reloading the page shows the same.
  await expect
    .poll(async () => {
      const settings = (await (await page.request.get("/api/notifications/settings")).json()) as {
        emailMode: string;
        types: { MENTIONED: { email: boolean } };
      };
      return `${settings.emailMode} ${String(settings.types.MENTIONED.email)}`;
    })
    .toBe("DAILY true");
  await page.reload();
  await expect(email.getByRole("switch", { name: "Erwähnung per E-Mail" })).toBeChecked();
  await expect(email.getByRole("radio", { name: "Täglich um 7 Uhr" })).toBeChecked();
  // "In der App" is a switch of its own.
  await expect(
    page.getByRole("group", { name: "In der App" }).getByRole("switch", { name: "Erwähnung" }),
  ).toBeChecked();

  // Back as it was: the account is shared with the other tests of this worker.
  await email.getByRole("switch", { name: "Erwähnung per E-Mail" }).click();
  await email.getByRole("radio", { name: "Sofort" }).click();
  await expect(email.getByRole("radio", { name: "Sofort" })).toBeChecked();
  await expect
    .poll(async () => {
      const settings = (await (await page.request.get("/api/notifications/settings")).json()) as {
        emailMode: string;
      };
      return settings.emailMode;
    })
    .toBe("INSTANT");
});

// D5 in the browser: once the admin has switched push on, a user switches it on for this
// device and sees it in the list. The push service is a stand-in: PushManager.subscribe gives
// a made-up address at a known service, the permission of the browser is given on asking, and
// the API sends nothing (DELIVERY_STUB=1).
test("push is switched on for this device, listed, and removed again (D5)", async ({
  page,
  playwright,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "one device is enough");
  test.skip(!AI_STAND_IN, "needs the API of the tests, which sends nothing");
  const admin = await playwright.request.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    storageState: { cookies: [], origins: [] },
  });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  expect((await admin.put("/api/system/push", { data: { enabled: true } })).status()).toBe(200);
  await admin.dispose();

  await page.addInitScript(
    (endpoint: string) => {
      let current: unknown = null;
      const proto = PushManager.prototype as unknown as Record<string, unknown>;
      proto["subscribe"] = (options: { applicationServerKey: Uint8Array }) => {
        current = {
          endpoint,
          options: { applicationServerKey: options.applicationServerKey.buffer },
          toJSON: () => ({ endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } }),
          unsubscribe: () => {
            current = null;
            return Promise.resolve(true);
          },
        };
        return Promise.resolve(current);
      };
      proto["getSubscription"] = () => Promise.resolve(current);
      // The headless browser of the tests knows no notifications and always says "denied";
      // the permission is a stand-in as well: asked once, it is given.
      let permission: NotificationPermission = "default";
      Object.defineProperty(Notification, "permission", { get: () => permission });
      Object.defineProperty(Notification, "requestPermission", {
        value: () => {
          permission = "granted";
          return Promise.resolve(permission);
        },
      });
    },
    `https://fcm.googleapis.com/fcm/send/e2e-${String(Date.now())}`,
  );

  await page.goto("/settings/notifications");
  // The service worker registers after the page has loaded.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  const push = page.getByRole("group", { name: "Push" });
  await expect(push.getByText("Auf diesem Gerät aus.")).toBeVisible();
  await push.getByRole("button", { name: "Einschalten" }).click();
  await expect(push.getByText("Auf diesem Gerät an.")).toBeVisible();
  const devices = push.getByRole("list", { name: "Angemeldete Geräte" });
  await expect(devices.getByText(/^Dieses Gerät, seit /)).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);

  await devices.getByRole("button", { name: / entfernen$/ }).click();
  await expect(push.getByText("Auf diesem Gerät aus.")).toBeVisible();
  await expect(devices).toHaveCount(0);
});

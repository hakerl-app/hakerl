import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";
import { freshAccount } from "../support/fresh-account.js";
import { layoutProblems } from "../support/layout.js";
import { appPages } from "../support/pages.js";

// The switch "DE | EN" (J8): before the sign-in, in the menu and under "Darstellung"; and a tour
// through every page in English, looking for German left over and for texts that do not fit.

interface Texts {
  [key: string]: string | Texts;
}
const locale = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../apps/web/src/i18n/locales/${name}.json`, import.meta.url), "utf8"),
  ) as Texts;

/** The German texts of the interface as patterns, without those that are the same in English. */
function germanTexts(): string[] {
  const found = new Set<string>();
  const english = new Set<string>();
  const walk = (texts: Texts, visit: (text: string) => void) => {
    for (const value of Object.values(texts)) {
      if (typeof value === "string") visit(value);
      else walk(value, visit);
    }
  };
  walk(locale("en"), (text) => english.add(text));
  walk(locale("de"), (text) => {
    // A text of hardly more than placeholders would match everything.
    const words = text.replaceAll(/\{\{\w+\}\}/g, "");
    if (english.has(text) || words.replaceAll(/[^\p{L}]/gu, "").length < 4) return;
    found.add(
      text.replaceAll(/[.*+?^$()|[\]\\]/g, String.raw`\$&`).replaceAll(/\{\{\w+\}\}/g, ".+?"),
    );
  });
  return [...found];
}
const GERMAN = germanTexts();

/** What people wrote themselves in the example data, and is a word of the interface as well. */
const WRITTEN = new Set(["Dringend", "Neuer Kunde"]);

/** German of the interface on this page: visible texts, names and placeholders. */
async function leftGerman(page: Page): Promise<string[]> {
  const shown = await page.evaluate(() => {
    const texts = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest("script, style")) continue;
      texts.add((node.textContent ?? "").trim());
    }
    for (const element of document.querySelectorAll("*")) {
      for (const name of ["aria-label", "placeholder", "title", "alt", "aria-roledescription"]) {
        texts.add((element.getAttribute(name) ?? "").trim());
      }
    }
    texts.add(document.title);
    return [...texts].filter((text) => text !== "");
  });
  const pattern = new RegExp(`^(?:${GERMAN.join("|")})$`, "u");
  return shown.filter((text) => !WRITTEN.has(text) && pattern.test(text));
}

const choice = (page: Page) => page.getByRole("radiogroup", { name: /^(?:Sprache|Language)$/ });

test("the switch on the sign-in page goes along into the account (J8)", async ({
  browser,
  account,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL: baseURL ?? "",
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  // The search for German finds what is there.
  expect(await leftGerman(page)).toContain("Passwort");
  await choice(page).getByRole("radio", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await leftGerman(page)).toEqual([]);

  // It stays after a reload, already before the app has started.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();

  await page.getByLabel("E-mail address").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My Day" })).toBeVisible();
  await expect
    .poll(
      async () =>
        ((await (await account.api.get("/api/auth/me")).json()) as { language: string }).language,
    )
    .toBe("en");
  // Other tests of this worker use the account in German.
  await account.api.patch("/api/profile", { data: { language: "de" } });
  await context.close();
});

test("the switch in the menu changes everything at once, and the way back (J8)", async ({
  browser,
  baseURL,
}, info) => {
  const { context, page, api } = await freshAccount(browser, baseURL ?? "");
  if (info.project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  const phone = info.project.name === "phone";
  if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  await choice(page).getByRole("radio", { name: "English" }).click();
  await expect(choice(page).getByRole("radio", { name: "English" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("lang", "en-GB");
  if (phone) await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1, name: "My tasks" })).toBeVisible();

  // The new-task line reads English (B4).
  const line = page.getByRole("textbox", { name: "New task" });
  await line.fill("Call the dentist tomorrow at 9am !high");
  await line.press("Enter");
  await expect(page.getByRole("link", { name: "Call the dentist", exact: true })).toBeVisible();
  const inbox = (await (await api.get("/api/inbox")).json()) as { name: string };
  expect(inbox.name).toBe("My tasks");

  if (phone) await page.getByRole("button", { name: "Open menu" }).click();
  await choice(page).getByRole("radio", { name: "Deutsch" }).click();
  await expect(choice(page).getByRole("radio", { name: "Deutsch" })).toBeChecked();
  if (phone) await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible();
  await context.close();
});

/** An admin whose account is in English, signed in. */
async function englishAdmin(page: Page): Promise<string> {
  const request = page.request;
  const post = async (path: string, data: object) => {
    const response = await request.post(path, { data, headers: CSRF });
    expect(response.ok(), `${path}: ${String(response.status())}`).toBe(true);
    return response;
  };
  await post("/api/auth/login", ADMIN);
  const email = `english-${String(Date.now())}-${String(Math.random()).slice(2, 8)}@hakerl.example`;
  const created = await post("/api/users", {
    email,
    name: "Emma English",
    role: "ADMIN",
    language: "en",
  });
  const { temporaryPassword } = (await created.json()) as { temporaryPassword: string };
  await post("/api/auth/logout", {});
  await post("/api/auth/login", { email, password: temporaryPassword });
  await post("/api/auth/password", {
    currentPassword: temporaryPassword,
    newPassword: "e2e-english-password",
  });
  // A project of its own, with a task of every kind: what people write is English as well.
  const project = (await (
    await post("/api/projects", {
      name: "Office move of the Berger law firm",
      visibility: "PRIVATE",
    })
  ).json()) as { id: string };
  const me = (await (await request.get("/api/auth/me")).json()) as { id: string };
  const board = (await (await request.get(`/api/projects/${project.id}/board`)).json()) as {
    columns: { id: string }[];
  };
  const day = (days: number) => ({
    date: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10),
  });
  const tasks: object[] = [
    { title: "Order the network cabinet", priority: "HIGH", due: day(0), starred: true },
    { title: "Agree on the date with the building management", due: day(-3) },
    { title: "Move the telephone system to the new address", due: { ...day(1), time: "09:30" } },
    { title: "Set up the printers on both floors", priority: "LOW", due: day(12) },
    { title: "Write the manual for the reception" },
  ];
  for (const [index, task] of tasks.entries()) {
    const columnId = board.columns[index % board.columns.length]?.id;
    await post(`/api/projects/${project.id}/tasks`, { ...task, columnId, assigneeIds: [me.id] });
  }
  return project.id;
}

// Three parts next to each other: the whole tour in one test would take too long.
const PARTS = 3;
for (let part = 0; part < PARTS; part += 1) {
  test(`every page fits and speaks English, part ${String(part + 1)} (J8)`, async ({
    browser,
    baseURL,
  }, info) => {
    test.setTimeout(150_000);
    const phone = info.project.name === "phone";
    const context = await browser.newContext({
      baseURL: baseURL ?? "",
      storageState: { cookies: [], origins: [] },
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      hasTouch: phone,
      isMobile: phone && info.project.use.browserName !== "firefox",
    });
    const page = await context.newPage();
    const project = await englishAdmin(page);
    const wrong: Record<string, string[]> = {};
    const pages = appPages(project).filter((_, index) => index % PARTS === part);
    for (const path of pages) {
      await page.goto(path);
      await expect(page.locator("header h1"), path).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: "Loading" })).toHaveCount(0);
      await atRest(page);
      const overflow = await pageOverflow(page);
      const found = [
        ...(await leftGerman(page)).map((text) => `German: ${text}`),
        ...(await layoutProblems(page)),
        ...(overflow > 0 ? [`${String(overflow)}px beyond the edge`] : []),
      ];
      if (found.length > 0) wrong[path.replace(project, "…")] = found;
    }
    expect(wrong).toEqual({});
    await context.close();
  });
}

test("windows of the app in English: task, menu, search, new user (J8)", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.context().clearCookies();
  const project = await englishAdmin(page);
  const phone = info.project.name === "phone";
  const look = async (what: string) => {
    await atRest(page);
    expect(await leftGerman(page), what).toEqual([]);
    expect(await layoutProblems(page), what).toEqual([]);
    expect(await pageOverflow(page), what).toBeLessThanOrEqual(0);
  };
  await page.goto(`/projects/${project}`);
  await page.locator("a[href^='/tasks/']").first().click();
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await look("task");
  await page.getByRole("button", { name: "Menu of the task", exact: true }).first().click();
  await expect(page.getByRole("menu")).toBeVisible();
  await look("menu of the task");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox").first()).toBeVisible();
  await look("search");
  await page.keyboard.press("Escape");
  if (phone) {
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await look("menu");
    await page.keyboard.press("Escape");
  }
  await page.goto("/settings/users");
  await page.getByRole("button", { name: "Create user" }).first().click();
  await expect(page.getByRole("dialog", { name: "Create user" })).toBeVisible();
  await look("new user");
});

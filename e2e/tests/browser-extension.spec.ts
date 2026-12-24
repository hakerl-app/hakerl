import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { type BrowserContext, chromium, type Page, type Worker } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { resolveFullChromiumExecutable } from "../support/chromium-path.js";
import { CSRF, expect, test } from "../support/fixtures.js";
import { unzip } from "../support/zip.js";

// The browser extension (F7, plan step 9): Einstellungen → Sicherheit offers
// both packages. Chromium loads the unpacked one from the download, it is set up with an access
// token and saves the open page with its selected text into the inbox, then into a list, which
// it remembers for the next time.

/** The few calls of the extension's API the test makes from its service worker. */
interface ExtensionApi {
  tabs: {
    query(query: { url: string }): Promise<{ windowId: number }[]>;
    create(properties: { url: string; windowId: number; active: boolean }): Promise<unknown>;
  };
  runtime: { getURL(path: string): string };
}

interface Manifest {
  manifest_version: number;
  version: string;
  permissions: string[];
  optional_host_permissions: string[];
  host_permissions?: string[];
  background: { service_worker?: string; scripts?: string[] };
  browser_specific_settings?: { gecko?: { id?: string } };
}

/** Writes the files of the package into a folder, refusing paths that leave it. */
function unpack(files: Map<string, Buffer>, folder: string): void {
  for (const [name, data] of files) {
    if (name.startsWith("/") || name.split("/").includes("..")) {
      throw new Error(`Unsafe path in the package: ${name}`);
    }
    const target = join(folder, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
}

/** Opens the window of the symbol as a tab beside the page, which stays the active tab. */
async function openPopup(context: BrowserContext, worker: Worker, page: Page): Promise<Page> {
  await page.bringToFront();
  const opened = context.waitForEvent("page");
  await worker.evaluate(async (url) => {
    const api = (globalThis as unknown as { chrome: ExtensionApi }).chrome;
    const [tab] = await api.tabs.query({ url });
    if (!tab) throw new Error(`No tab with ${url}`);
    await api.tabs.create({
      url: api.runtime.getURL("popup.html"),
      windowId: tab.windowId,
      active: false,
    });
  }, page.url());
  const popup = await opened;
  await expect(popup).toHaveURL(/\/popup\.html$/);
  return popup;
}

test("the browser extension saves the open page into the inbox and a list (F7)", async ({
  page,
  account,
  baseURL,
  browserName,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Browser-Erweiterungen gibt es nur am Computer.");
  test.skip(browserName !== "chromium", "Playwright loads an extension in Chromium only.");
  test.setTimeout(180_000);
  const origin = new URL(baseURL ?? "http://127.0.0.1:4173").origin;

  // Einstellungen → Sicherheit: both packages and the address to type in.
  await page.goto("/settings/security");
  const section = page.getByRole("region", { name: "Browser-Erweiterung" });
  await expect(section.locator("code")).toHaveText(origin);
  const downloading = page.waitForEvent("download");
  await section.getByRole("link", { name: "Für Chrome und Edge herunterladen" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("hakerl-chromium.zip");
  const packagePath = testInfo.outputPath("hakerl-chromium.zip");
  await download.saveAs(packagePath);
  await expect(section.getByRole("link", { name: "Für Firefox herunterladen" })).toHaveAttribute(
    "href",
    "/erweiterung/hakerl-firefox.zip",
  );

  // The Firefox package has the same files with a background script instead of a worker.
  const firefoxAnswer = await page.request.get("/erweiterung/hakerl-firefox.zip");
  expect(firefoxAnswer.status()).toBe(200);
  const firefox = unzip(await firefoxAnswer.body());
  const firefoxManifest = JSON.parse(firefox.get("manifest.json")?.toString() ?? "{}") as Manifest;
  expect(firefoxManifest.background).toEqual({ scripts: ["background.js"] });
  expect(firefoxManifest.browser_specific_settings?.gecko?.id).toBe("erweiterung@hakerl.local");

  const files = unzip(readFileSync(packagePath));
  const manifest = JSON.parse(files.get("manifest.json")?.toString() ?? "{}") as Manifest;
  expect(manifest).toMatchObject({
    manifest_version: 3,
    permissions: ["activeTab", "scripting", "contextMenus", "storage"],
    optional_host_permissions: ["https://*/*", "http://*/*"],
    background: { service_worker: "background.js" },
  });
  expect(manifest.host_permissions).toBeUndefined();
  for (const name of [
    "popup.html",
    "options.html",
    "popup.js",
    "ui.css",
    "_locales/de/messages.json",
  ]) {
    expect(files.has(name), name).toBe(true);
  }
  // The browser asks for the address of Hakerl when the extension is set up. A test cannot
  // click in that question, so the unpacked copy has this one permission from the start.
  manifest.host_permissions = [`${new URL(origin).protocol}//${new URL(origin).hostname}/*`];
  files.set("manifest.json", Buffer.from(JSON.stringify(manifest)));
  const folder = testInfo.outputPath("extension");
  unpack(files, folder);

  const made = await account.api.post("/api/auth/tokens", {
    headers: CSRF,
    data: { name: "Browser-Erweiterung", readOnly: false, password: account.password },
  });
  expect(made.status()).toBe(201);
  const { token, info } = (await made.json()) as { token: string; info: { id: string } };
  const listName = `Lesen ${String(Date.now())}`;
  const createdList = await account.api.post("/api/projects", {
    headers: CSRF,
    data: { name: listName, visibility: "PRIVATE", kind: "LIST" },
  });
  expect(createdList.status()).toBe(201);
  const list = (await createdList.json()) as { id: string };
  const inbox = (await (await account.api.get("/api/inbox")).json()) as { id: string };

  const executablePath = resolveFullChromiumExecutable();
  const context = await chromium.launchPersistentContext(testInfo.outputPath("profile"), {
    ...(executablePath ? { executablePath } : { channel: "chromium" }),
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`, "--lang=de-AT"],
    env: { ...process.env, LANGUAGE: "de_AT", LANG: "de_AT.UTF-8" },
    locale: "de-AT",
    viewport: { width: 1280, height: 800 },
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;

    // Not set up: the window of the symbol leads to the settings.
    const hakerl = context.pages()[0] ?? (await context.newPage());
    await hakerl.goto(`${origin}/offline.html`);
    const first = await openPopup(context, worker, hakerl);
    await expect(first.getByText("Die Erweiterung ist noch nicht eingerichtet.")).toBeVisible();
    await expect(first.getByRole("button", { name: "Einrichten" })).toBeVisible();
    await first.close();

    // The settings: address and token, "Speichern und prüfen" names the account.
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/options.html`);
    await expect(
      options.getByRole("heading", { name: "Hakerl: Einstellungen der Erweiterung" }),
    ).toBeVisible();
    await options.getByRole("button", { name: "Speichern und prüfen" }).click();
    await expect(options.getByText("Gib das Zugriffstoken ein.")).toBeVisible();
    await options.getByLabel("Adresse von Hakerl").fill(origin);
    await options.getByLabel("Zugriffstoken").fill(token);
    await options.getByRole("button", { name: "Speichern und prüfen" }).click();
    await expect(options.getByText(`Verbunden als Erika Test (${account.email}).`)).toBeVisible();
    await expect(options.getByRole("button", { name: "Trennen" })).toBeVisible();
    await expectNoAccessibilityViolations(options);
    expect(await tooSmallTargets(options)).toEqual([]);
    await options.close();

    // The open page with a marked sentence: title, note and the inbox come by themselves.
    await hakerl.bringToFront();
    await hakerl.evaluate(() => {
      const paragraph = document.querySelector("main p");
      if (!paragraph) throw new Error("No paragraph");
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
    const marked = await hakerl.evaluate(() => window.getSelection()?.toString().trim() ?? "");
    expect(marked).toContain("Hakerl erreicht den Server gerade nicht.");

    const popup = await openPopup(context, worker, hakerl);
    await expect(popup.getByRole("heading", { name: "In Hakerl speichern" })).toBeVisible();
    await expect(popup.getByLabel("Titel")).toHaveValue("Keine Verbindung – Hakerl");
    await expect(popup.getByLabel("Notiz")).toHaveValue(
      /Hakerl erreicht den Server gerade nicht\./,
    );
    const targetSelect = popup.getByLabel("Ziel");
    await expect(targetSelect.locator("option", { hasText: listName })).toHaveCount(1);
    await expect(targetSelect).toHaveValue("inbox");
    await expectNoAccessibilityViolations(popup);
    expect(await tooSmallTargets(popup)).toEqual([]);
    await popup.getByRole("button", { name: "Anlegen" }).click();
    await expect(popup.getByText("Gespeichert.")).toBeVisible();
    const link = popup.getByRole("link", { name: "In Hakerl öffnen" });
    await expect(link).toHaveAttribute("href", new RegExp(`^${origin}/tasks/[0-9a-f-]{36}$`));
    const inboxTaskId = ((await link.getAttribute("href")) ?? "").split("/").pop() ?? "";
    await popup.close();

    const inboxTask = (await (await account.api.get(`/api/tasks/${inboxTaskId}`)).json()) as {
      title: string;
      description: string;
      projectId: string;
    };
    expect(inboxTask.title).toBe("Keine Verbindung – Hakerl");
    expect(inboxTask.projectId).toBe(inbox.id);
    expect(inboxTask.description).toContain("Hakerl erreicht den Server gerade nicht.");
    expect(inboxTask.description).toContain(`${origin}/offline.html`);

    // Into the list, with an own title; the next window starts with that list.
    const second = await openPopup(context, worker, hakerl);
    await second.getByLabel("Titel").fill("Seite später lesen");
    await expect(second.getByLabel("Ziel").locator("option", { hasText: listName })).toHaveCount(1);
    await second.getByLabel("Ziel").selectOption({ label: listName });
    await second.getByRole("button", { name: "Anlegen" }).click();
    await expect(second.getByText("Gespeichert.")).toBeVisible();
    const listTaskId =
      ((await second.getByRole("link", { name: "In Hakerl öffnen" }).getAttribute("href")) ?? "")
        .split("/")
        .pop() ?? "";
    await second.close();
    const listTask = (await (await account.api.get(`/api/tasks/${listTaskId}`)).json()) as {
      title: string;
      description: string;
      projectId: string;
    };
    expect(listTask).toMatchObject({ title: "Seite später lesen", projectId: list.id });
    expect(listTask.description).toContain(`${origin}/offline.html`);

    const third = await openPopup(context, worker, hakerl);
    await expect(third.getByLabel("Ziel").locator("option", { hasText: listName })).toHaveCount(1);
    await expect(third.getByLabel("Ziel")).toHaveValue(list.id);
    await third.close();

    // A revoked token: the window says what to do instead of failing silently.
    const revoked = await account.api.delete(`/api/auth/tokens/${info.id}`, { headers: CSRF });
    expect(revoked.status()).toBe(204);
    const fourth = await openPopup(context, worker, hakerl);
    await expect(fourth.getByRole("alert")).toHaveText(
      "Das Token gilt nicht oder nicht mehr. Erzeuge in Hakerl ein neues und trag es in den Einstellungen der Erweiterung ein.",
    );
    await fourth.close();
  } finally {
    await context.close();
  }
});

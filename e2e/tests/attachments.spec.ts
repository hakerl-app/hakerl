import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import {} from "../support/task.js";

// Acceptance of Phase 2 (plan): attachments are uploaded, shown and delivered only
// to people with access (A10).

/** A real picture: one pixel, PNG. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const PDF = Buffer.from("%PDF-1.7\n% Angebot für den Router-Tausch\n");

test("files are uploaded, shown and delivered only to people with access (A10)", async ({
  page,
  account,
  playwright,
  baseURL,
  browserName,
}, testInfo) => {
  const created = await account.api.post("/api/projects", {
    data: { name: `Anhänge ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Router tauschen" },
    })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  const section = page.getByRole("region", { name: "Anhänge" });
  await expect(section.getByRole("listitem")).toHaveCount(0);
  await expect(section.getByText(/Höchstens \d+ MB je Datei/)).toBeVisible();

  // A picture and a document in one go.
  const input = section.getByLabel("Dateien hochladen");
  await input.setInputFiles([
    { name: "Rack vorne.png", mimeType: "image/png", buffer: PIXEL },
    { name: "Angebot Router.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  const picture = section.getByRole("link", { name: /^Bild öffnen: Rack vorne\.png/ });
  await expect(picture).toBeVisible();
  // The picture is really shown: the browser decoded it.
  await expect
    .poll(() => picture.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);
  const document = section.getByRole("link", { name: /^Herunterladen: Angebot Router\.pdf/ });
  await expect(document).toBeVisible();

  // The document comes back as a download with its name and content.
  const [download] = await Promise.all([page.waitForEvent("download"), document.click()]);
  // The WebKit of Playwright writes a space in the name as an underscore.
  const suggested = download.suggestedFilename();
  expect(browserName === "webkit" ? suggested.replace("_", " ") : suggested).toBe(
    "Angebot Router.pdf",
  );
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).equals(PDF)).toBe(true);

  // A program is refused before it is sent.
  await input.setInputFiles({
    name: "setup.exe",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("MZ"),
  });
  await expect(section.getByRole("alert")).toHaveText(
    "setup.exe: Dieser Dateityp ist nicht erlaubt.",
  );

  // A link, typed without "https://". Its form opens on demand (U12) and takes the focus.
  await expect(section.getByRole("textbox", { name: "Adresse des Links" })).toHaveCount(0);
  await section.getByRole("button", { name: "Link hinzufügen" }).click();
  await expect(section.getByRole("textbox", { name: "Adresse des Links" })).toBeFocused();
  await section.getByRole("textbox", { name: "Adresse des Links" }).fill("wiki.example.com/router");
  await section.getByRole("textbox", { name: "Titel (optional)" }).fill("Anleitung im Wiki");
  await section.getByRole("button", { name: "Link hinzufügen" }).click();
  const link = section.getByRole("link", { name: /^Link öffnen: Anleitung im Wiki/ });
  await expect(link).toHaveAttribute("href", "https://wiki.example.com/router");
  // Added: the form is closed again and the focus is back on the button.
  await expect(section.getByRole("textbox", { name: "Adresse des Links" })).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Link hinzufügen" })).toBeFocused();
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // The list counts the attachments.
  await page.goto(`/projects/${project.id}`);
  await expect(
    page.getByRole("listitem").filter({ hasText: "Router tauschen" }).getByText("3 Anhänge"),
  ).toBeAttached();
  await expectNoAccessibilityViolations(page);

  // Delivery: the owner gets the file with strict headers; a stranger and a visitor get nothing.
  const attachments = (
    (await (await account.api.get(`/api/tasks/${task.id}`)).json()) as {
      attachments: { id: string; name: string }[];
    }
  ).attachments;
  const pictureId = attachments.find((entry) => entry.name === "Rack vorne.png")?.id ?? "";
  const own = await account.api.get(`/api/attachments/${pictureId}/file`);
  expect(own.status()).toBe(200);
  expect(own.headers()).toMatchObject({
    "content-type": "image/png",
    "content-disposition": `inline; filename="Rack vorne.png"; filename*=UTF-8''Rack%20vorne.png`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
  });
  expect((await own.body()).equals(PIXEL)).toBe(true);

  const options = { ...(baseURL ? { baseURL } : {}), extraHTTPHeaders: CSRF };
  const max = await playwright.request.newContext(options);
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  expect((await max.get(`/api/attachments/${pictureId}/file`)).status()).toBe(404);
  expect(
    (
      await max.post(`/api/tasks/${task.id}/attachments?name=x.txt`, {
        headers: { "Content-Type": "application/octet-stream" },
        data: Buffer.from("x"),
      })
    ).status(),
  ).toBe(404);
  await max.dispose();
  // Without the session of the test account, which new contexts would otherwise inherit.
  const visitor = await playwright.request.newContext({
    ...options,
    storageState: { cookies: [], origins: [] },
  });
  expect((await visitor.get(`/api/attachments/${pictureId}/file`)).status()).toBe(401);
  await visitor.dispose();

  // Removing needs a second step; afterwards the file is gone for everybody.
  await page.goto(`/tasks/${task.id}`);
  // With the keyboard: Enter asks, the focus moves to the confirmation, Escape takes it back.
  const remove = section.getByRole("button", { name: "Löschen: Rack vorne.png" });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("button", { name: "Wirklich löschen" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picture).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await section.getByRole("button", { name: "Wirklich löschen" }).click();
  await expect(picture).toHaveCount(0);
  expect((await account.api.get(`/api/attachments/${pictureId}/file`)).status()).toBe(404);
});

test("a reader sees attachments but cannot change them (A10)", async ({
  browser,
  account,
  baseURL,
}, testInfo) => {
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const created = await account.api.post("/api/projects", {
    data: { name: `Anhänge lesen ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: maxId, role: "READ" }] },
  });
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, { data: { title: "Plan prüfen" } })
  ).json()) as { id: string };
  expect(
    (
      await account.api.post(`/api/tasks/${task.id}/attachments?name=Plan.png`, {
        headers: { "Content-Type": "application/octet-stream" },
        data: PIXEL,
      })
    ).status(),
  ).toBe(201);

  // Max signs in with his own browser session.
  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
    viewport: testInfo.project.use.viewport ?? null,
  });
  const page = await context.newPage();
  await page.goto(`/tasks/${task.id}`);
  await page.getByLabel("E-Mail-Adresse").fill(MEMBER.email);
  await page.getByLabel("Passwort").fill(MEMBER.password);
  await page.getByRole("button", { name: "Anmelden" }).click();

  const section = page.getByRole("region", { name: "Anhänge" });
  const picture = section.getByRole("link", { name: /^Bild öffnen: Plan\.png/ });
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);
  await expect(section.getByRole("button")).toHaveCount(0);
  await expect(section.getByRole("textbox")).toHaveCount(0);
  await expect(section.getByLabel("Dateien hochladen")).toHaveCount(0);
  await context.close();
});

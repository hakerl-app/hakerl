import { allowClipboard } from "../support/clipboard.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";

// D6 for phase 14 (plan step 17): what Erika changes shows in Max's window at
// once, without reloading it: the limit of a column (C13), the colour of the project and a
// cover (C15), pasted lines in their order (B8) and a move in the matrix (B10). Max's page
// carries a mark; a reload would wipe it.

/** A picture of 1 × 1 pixel, enough for a cover. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("limit, colour, cover, pasted lines and the matrix show in a second window (D6)", async ({
  page,
  account,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "two windows side by side: once is enough");
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${String(Date.now())}`;
  const api = account.api;

  // Erika's project, shared with Max; a task for Max.
  const directory = (await (await api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const { id: projectId } = (await (
    await api.post("/api/projects", { data: { name: `Live ${tag}`, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const { columns } = (await (await api.get(`/api/projects/${projectId}/board`)).json()) as {
    columns: { id: string; name: string }[];
  };
  const column = (name: string) => columns.find((entry) => entry.name === name)?.id ?? "";
  expect(
    (
      await api.put(`/api/projects/${projectId}/shares`, {
        data: { users: [{ userId: maxId, role: "EDIT" }] },
      })
    ).status(),
  ).toBe(200);
  const first = (await (
    await api.post(`/api/projects/${projectId}/tasks`, {
      data: { title: `Erste ${tag}`, columnId: column("Offen"), assigneeIds: [maxId] },
    })
  ).json()) as { id: string };

  // Window B: Max, in a browser of his own.
  const max = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  expect(
    (await max.request.post("/api/auth/login", { data: MEMBER, headers: CSRF })).status(),
  ).toBe(200);
  const other = await max.newPage();
  const mark = () =>
    other.evaluate(() => {
      (window as unknown as { noReload?: boolean }).noReload = true;
    });
  const notReloaded = () =>
    other.evaluate(() => (window as unknown as { noReload?: boolean }).noReload === true);
  const soon = { timeout: 5000 };
  await other.goto(`/projects/${projectId}`);
  const boardB = other.getByRole("group", { name: "Board" });
  const regionB = (name: string) => boardB.getByRole("region", { name, exact: true });
  await expect(regionB("Offen").getByRole("article")).toHaveText([new RegExp(`Erste ${tag}`)]);
  await mark();

  // (1) A limit for "In Arbeit" (C13).
  await api.patch(`/api/columns/${column("In Arbeit")}`, { data: { limit: 3 } });
  await expect(regionB("In Arbeit").locator("[data-column-limit]")).toHaveAttribute(
    "title",
    "0 von höchstens 3 offenen Karten",
    soon,
  );

  // (2) The colour of the project: the stripe of the card (C15).
  await api.patch(`/api/projects/${projectId}`, { data: { color: "gruen" } });
  await expect(other.locator(`[data-task-row="${first.id}"] [data-card-stripe]`)).toHaveAttribute(
    "data-card-stripe",
    "gruen",
    soon,
  );

  // (3) A cover on the card (C15).
  const uploaded = await api.post(`/api/tasks/${first.id}/attachments?name=Bild.png`, {
    headers: { "Content-Type": "application/octet-stream", ...CSRF },
    data: PIXEL,
  });
  expect(uploaded.status()).toBe(201);
  const pictureId =
    ((await uploaded.json()) as { attachments: { id: string }[] }).attachments[0]?.id ?? "";
  const cover = await api.put(`/api/attachments/${pictureId}/cover`, {
    headers: { "Content-Type": "image/png", ...CSRF },
    data: PIXEL,
  });
  expect(cover.status()).toBe(200);
  await expect(
    regionB("Offen")
      .getByRole("article", { name: `Erste ${tag}` })
      .locator("img[data-card-cover]"),
  ).toBeVisible(soon);
  expect(await notReloaded()).toBe(true);

  // (4) Erika pastes three lines into "Offen" (B8); they show in Max's window in order.
  await allowClipboard(page);
  await page.goto(`/projects/${projectId}`);
  await page.getByRole("button", { name: "Aufgabe in Offen anlegen" }).click();
  await expect(page.getByRole("textbox", { name: "Neue Aufgabe in Offen" })).toBeFocused();
  const lines = ["Eins", "Zwei", "Drei"].map((word) => `${word} ${tag}`);
  await page.evaluate((value) => navigator.clipboard.writeText(value), lines.join("\n"));
  await page.keyboard.press("ControlOrMeta+V");
  await page.getByRole("button", { name: "3 Aufgaben anlegen" }).click();
  await expect(regionB("Offen").getByRole("article")).toHaveText(
    [`Erste ${tag}`, ...lines].map((title) => new RegExp(title)),
    soon,
  );
  expect(await notReloaded()).toBe(true);

  // (5) The matrix: Erika gives the task a star and "Hoch"; it moves to "Sofort tun" (B10).
  await other.goto("/matrix");
  const field = (name: string) =>
    other.getByRole("main").getByRole("region", { name: new RegExp(`^${name}`) });
  await expect(field("Später").getByText(`Erste ${tag}`, { exact: true })).toBeVisible();
  await mark();
  await api.patch(`/api/tasks/${first.id}`, { data: { starred: true, priority: "HIGH" } });
  await expect(field("Sofort tun").getByText(`Erste ${tag}`, { exact: true })).toBeVisible(soon);
  await expect(field("Später").getByText(`Erste ${tag}`, { exact: true })).toHaveCount(0);
  expect(await notReloaded()).toBe(true);
  await max.close();
});

import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";

// Notes (C19) with two people at once: a note is made, linked and found, a change of somebody
// else is never lost, and the trash gives the note back.

test("a note is written, linked and found; nobody overwrites the other (C19)", async ({
  page,
  account,
  browser,
  baseURL,
}, testInfo) => {
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const max = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const tag = `${testInfo.project.name}${String(Date.now())}`;
  const project = (await (
    await account.api.post("/api/projects", {
      data: { name: `Notizen ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: max, role: "EDIT" }] },
  });
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: `Router ${tag}` },
    })
  ).json()) as { id: string };

  // From the menu of the project to its notes, and to the first one.
  await page.goto(`/projects/${project.id}`);
  await page.getByRole("button", { name: "Menü des Projekts", exact: true }).click();
  await page.getByRole("menuitem", { name: "Notizen" }).click();
  await expect(page.getByRole("heading", { name: "Noch keine Notizen" })).toBeVisible();
  await page.getByRole("button", { name: "Notiz anlegen" }).click();
  await page.getByRole("textbox", { name: "Titel" }).fill(`Übergabe ${tag}`);
  await page.getByRole("button", { name: "Anlegen", exact: true }).click();
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await expect(text).toBeFocused();
  await text.fill(`# Ablauf\n\n- Schlüssel${tag} holen\n- **Router** tauschen`);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("heading", { name: "Ablauf" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bearbeiten" })).toBeFocused();
  const address = page.url();
  const noteId = address.split("/").at(-1) ?? "";

  // Linked with a task, which names the note in turn.
  await page.getByRole("button", { name: "Aufgabe verknüpfen" }).click();
  await page.getByRole("button", { name: new RegExp(`Router ${tag}`) }).click();
  const link = page.getByRole("link", { name: `Router ${tag}` });
  await expect(link).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("link", { name: `Übergabe ${tag}` }).click();
  await expect(page).toHaveURL(address);

  // Somebody else saves while this person writes: it shows at once, and both texts stay.
  const other = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
  });
  try {
    await other.request.post("/api/auth/login", {
      data: { email: MEMBER.email, password: MEMBER.password },
    });
    await page.getByRole("button", { name: "Bearbeiten" }).click();
    await text.fill("Mein neuer Text");
    const answer = await other.request.patch(`/api/notes/${noteId}`, {
      data: { version: 2, body: "Der Text von Max" },
    });
    expect(answer.status()).toBe(200);
    const both = page.getByRole("region", { name: "Zwei Fassungen" });
    await expect(both.getByRole("textbox")).toHaveValue("Der Text von Max");
    await expect(page.getByRole("textbox", { name: "Deine Fassung" })).toHaveValue(
      "Mein neuer Text",
    );
    await expectNoAccessibilityViolations(page);
    expect(await tooSmallTargets(page)).toEqual([]);
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    await both.getByRole("button", { name: "Meine Fassung speichern" }).click();
    await expect(page.getByText("Mein neuer Text")).toBeVisible();
    await expect(both).toHaveCount(0);
  } finally {
    await other.close();
  }

  // Found by its text, then into the trash and back.
  await page.goto(`/search?q=${encodeURIComponent(`Übergabe ${tag}`)}`);
  await page
    .getByRole("region", { name: "Gefundene Notizen" })
    .getByRole("link", { name: new RegExp(`Übergabe ${tag}`) })
    .click();
  await page.getByRole("button", { name: "In den Papierkorb" }).click();
  await expect(page.getByRole("heading", { name: "Noch keine Notizen" })).toBeVisible();
  await page.goto(`/projects/${project.id}/trash`);
  await expectNoAccessibilityViolations(page);
  await page.getByRole("button", { name: `Wiederherstellen: Übergabe ${tag}` }).click();
  await expect(page.getByRole("heading", { name: "Notizen im Papierkorb" })).toHaveCount(0);
  await page.goto(address);
  await expect(page.getByText("Mein neuer Text")).toBeVisible();
});

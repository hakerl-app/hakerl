import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { ADMIN, CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { expectedColours } from "../support/theme.js";

// A11 in the interface: comments with @mentions of people who have access to the project.

test("comments are written with a mention, changed and removed (A11)", async ({
  page,
  account,
  setTheme,
  playwright,
  baseURL,
}, testInfo) => {
  await setTheme({ template: "stahlblau", mode: "light" });
  // Erika's private project, shared with Max who may edit.
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const idOf = (name: string) => directory.find((person) => person.name === name)?.id ?? "";
  const created = await account.api.post("/api/projects", {
    data: { name: `Kommentare ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
  });
  const project = (await created.json()) as { id: string };
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: idOf(MEMBER.name), role: "EDIT" }] },
  });
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, {
      data: { title: "Router tauschen" },
    })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  const section = page.getByRole("region", { name: "Kommentare" });
  await expect(section.getByText("Noch keine Kommentare.")).toBeVisible();

  // Typing "@" offers the other people of the project, nobody else; the keyboard picks one.
  // (On a phone the field stands at the lower edge of the screen, outside the section: V39.)
  const field = page.getByRole("textbox", { name: "Kommentar schreiben" });
  await field.click();
  await field.pressSequentially("Bitte @");
  const list = page.getByRole("listbox", { name: "Personen zum Erwähnen" });
  await expect(list.getByRole("option")).toHaveText([/Max Steiner$/]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await field.pressSequentially("max");
  await expect(list.getByRole("option")).toHaveCount(1);
  await field.press("Enter");
  await expect(field).toHaveValue("Bitte @Max Steiner ");
  await expect(list).toHaveCount(0);
  await field.pressSequentially("den Termin abstimmen.");
  // In a wide window Enter sends, and there is no button next to the field. On a phone Enter
  // is a new line, and the arrow in the field sends.
  if (testInfo.project.name === "desktop") {
    await expect(page.getByRole("button", { name: /Kommentieren|Kommentar senden/ })).toHaveCount(
      0,
    );
    await field.press("Enter");
  } else {
    await page.getByRole("button", { name: "Kommentar senden" }).click();
  }

  const own = section.getByRole("article", { name: `Kommentar von ${account.name}` });
  await expect(own.getByText("den Termin abstimmen.")).toBeVisible();
  await expect(field).toHaveValue("");
  // The mention is set off with the soft accent pair of the template.
  const colours = expectedColours("stahlblau", "light");
  const mention = own.getByText("@Max Steiner", { exact: true });
  await expect(mention).toHaveCSS("background-color", colours.soft);
  await expect(mention).toHaveCSS("color", colours.softText);

  // Max finds himself mentioned and answers.
  const options = { ...(baseURL ? { baseURL } : {}), extraHTTPHeaders: CSRF };
  const max = await playwright.request.newContext({
    ...options,
    storageState: { cookies: [], origins: [] },
  });
  expect((await max.post("/api/auth/login", { data: MEMBER })).status()).toBe(200);
  const seen = (await (await max.get(`/api/tasks/${task.id}/comments`)).json()) as {
    body: string;
    mentions: { id: string; name: string }[];
    canEdit: boolean;
  }[];
  expect(seen).toMatchObject([
    {
      body: "Bitte @Max Steiner den Termin abstimmen.",
      mentions: [{ id: idOf(MEMBER.name), name: MEMBER.name }],
      canEdit: false,
    },
  ]);
  expect(
    (await max.post(`/api/tasks/${task.id}/comments`, { data: { body: "Mache ich." } })).status(),
  ).toBe(201);
  // Somebody without access to the project cannot be mentioned.
  const refused = await max.post(`/api/tasks/${task.id}/comments`, {
    data: { body: `@${ADMIN.name} zur Info`, mentionIds: [idOf(ADMIN.name)] },
  });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toMatchObject({ code: "MENTION_WITHOUT_ACCESS" });
  await max.dispose();

  // The admin has no insight into this private project.
  const admin = await playwright.request.newContext({
    ...options,
    storageState: { cookies: [], origins: [] },
  });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  expect((await admin.get(`/api/tasks/${task.id}/comments`)).status()).toBe(404);
  await admin.dispose();

  // Erika owns the project: she may remove the answer of Max, but not change it.
  await page.reload();
  const answer = section.getByRole("article", { name: "Kommentar von Max Steiner" });
  await expect(answer.getByText("Mache ich.")).toBeVisible();
  await expect(answer.getByRole("button")).toHaveText(["Löschen"]);
  await expect(own.getByRole("button")).toHaveText(["Bearbeiten", "Löschen"]);
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  // She changes her own comment; it is marked as edited and keeps the mention.
  await own.getByRole("button", { name: /^Bearbeiten: Kommentar von/ }).click();
  const edit = own.getByRole("textbox", { name: "Kommentar bearbeiten" });
  await expect(edit).toHaveValue("Bitte @Max Steiner den Termin abstimmen.");
  // The focus is in the field, behind the text: typing continues the comment.
  await expect(edit).toBeFocused();
  await page.keyboard.type(" Danke!");
  await expect(edit).toHaveValue("Bitte @Max Steiner den Termin abstimmen. Danke!");
  await own.getByRole("button", { name: "Speichern" }).click();
  await expect(own.getByText("den Termin abstimmen. Danke!")).toBeVisible();
  await expect(own.getByText("bearbeitet")).toBeVisible();
  // The focus returns to the button that opened the field.
  await expect(own.getByRole("button", { name: /^Bearbeiten: Kommentar von/ })).toBeFocused();
  await expect(own.getByText("@Max Steiner", { exact: true })).toHaveCSS(
    "background-color",
    colours.soft,
  );

  // The list counts the comments.
  await page.goto(`/projects/${project.id}`);
  await expect(
    page.getByRole("listitem").filter({ hasText: "Router tauschen" }).getByText("2 Kommentare"),
  ).toBeAttached();
  await expectNoAccessibilityViolations(page);

  // Removing needs a second step.
  await page.goto(`/tasks/${task.id}`);
  await answer.getByRole("button", { name: /^Löschen: Kommentar von Max Steiner/ }).click();
  await expect(answer).toBeVisible();
  await answer.getByRole("button", { name: "Wirklich löschen" }).click();
  await expect(answer).toHaveCount(0);
  await expect(own).toBeVisible();
});

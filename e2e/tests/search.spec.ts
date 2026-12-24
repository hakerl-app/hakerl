import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { taskPanel } from "../support/task.js";

// G1 in the interface: searching from the header and on the search page. The test account is
// shared by the tests of a worker, so every search uses a word of this test alone.

test("the search finds tasks by title, description, checklist and comment (G1)", async ({
  page,
  account,
}, testInfo) => {
  const word = `Quarz${testInfo.project.name}${String(Date.now()).slice(-7)}`;
  const phone = testInfo.project.name === "phone";
  const created = await account.api.post("/api/projects", {
    data: { name: `Suche ${word}`, visibility: "PRIVATE" },
  });
  const { id: projectId } = (await created.json()) as { id: string };
  const addTask = async (title: string, extra: object = {}) =>
    (
      (await (
        await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title, ...extra } })
      ).json()) as { id: string }
    ).id;
  await addTask(`${word} bestellen`);
  await addTask("Nur in der Beschreibung", {
    description: `Der Lieferant für ${word} sitzt in Linz.`,
  });
  const withItem = await addTask("Nur in der Checkliste");
  await account.api.post(`/api/tasks/${withItem}/subtasks`, { data: { title: `${word} wiegen` } });
  const withComment = await addTask("Nur im Kommentar");
  await account.api.post(`/api/tasks/${withComment}/comments`, {
    data: { body: `Bitte ${word} nicht vergessen.` },
  });
  await addTask("Ganz ohne das Wort");

  // From any page: the search area in the header (on a phone the lens alone) opens the
  // command search (V51), whose field takes the keyboard. The key "/" does the same.
  await page.goto("/planned");
  const header = page.getByRole("banner");
  const palette = page.getByRole("dialog", { name: "Suchen und Befehle" });
  const field = palette.getByRole("combobox", { name: "Suchen oder Befehl" });
  if (phone) {
    await header.getByRole("button", { name: "Suchen", exact: true }).click();
  } else {
    await expect(header.getByRole("button", { name: "Suchen", exact: true })).toBeVisible();
    await page.keyboard.press("/");
  }
  await expect(field).toBeFocused();
  await field.fill(word);
  // The first hits show while typing; the last entry leads to all of them (V24).
  await expect(palette.getByRole("group", { name: "Aufgaben" }).getByRole("option")).toHaveCount(4);
  await expectNoAccessibilityViolations(page);
  await palette.getByRole("option", { name: "Alle Treffer anzeigen" }).click();
  await expect(page).toHaveURL(new RegExp(`/search\\?q=${word}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Suche" })).toBeVisible();
  await expect(palette).toHaveCount(0);

  const main = page.getByRole("main");
  // The page has no field of its own (V24); the header shows the text.
  await expect(main.locator("input:not([type=checkbox]), textarea")).toHaveCount(0);
  const again = header.getByRole("button", { name: `Suchen: ${word}` });
  await expect(again).toBeVisible();
  await expect(main.getByRole("status")).toHaveText("Gefunden: 4 Aufgaben, 1 Projekt oder Liste.");
  await expect(
    main.getByRole("region", { name: "Gefundene Projekte und Listen" }).getByRole("link"),
  ).toContainText(`Suche ${word}`);
  const tasks = main.getByRole("region", { name: "Gefundene Aufgaben" });
  const item = (title: string) => tasks.getByRole("listitem").filter({ hasText: title });
  await expect(tasks.getByRole("listitem")).toHaveCount(4);
  // The hit in the title comes first; the others say where the word stands and mark it.
  await expect(tasks.getByRole("listitem").first()).toContainText(`${word} bestellen`);
  // A snippet is the stretch around the word; "…" stands where the text goes on.
  await expect(item("Nur in der Beschreibung")).toContainText("Beschreibung: ");
  await expect(item("Nur in der Beschreibung")).toContainText(
    `Lieferant für ${word} sitzt in Linz`,
  );
  await expect(item("Nur in der Checkliste")).toContainText(`Unteraufgabe: ${word} wiegen`);
  await expect(item("Nur im Kommentar")).toContainText("Kommentar: ");
  await expect(item("Nur im Kommentar")).toContainText(`${word} nicht vergessen`);
  await expect(item("Nur im Kommentar").locator("mark")).toHaveText(word);
  await expect(tasks.getByText("Ganz ohne das Wort")).toHaveCount(0);

  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(0);

  // The beginning of the word is enough: the header opens the command search with the text.
  await again.click();
  await expect(field).toHaveValue(word);
  await field.fill(word.slice(0, 10));
  await palette.getByRole("option", { name: "Alle Treffer anzeigen" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]q=${word.slice(0, 10)}$`));
  await expect(main.getByRole("status")).toHaveText("Gefunden: 4 Aufgaben, 1 Projekt oder Liste.");
  // A text nobody wrote finds nothing; the empty state offers another search (V44).
  await header.getByRole("button", { name: /^Suchen: / }).click();
  await field.fill(`${word}xyz`);
  await palette.getByRole("option", { name: "Alle Treffer anzeigen" }).click();
  await expect(main.getByRole("status")).toHaveText(`Nichts gefunden für „${word}xyz“.`);
  await expect(main.getByRole("heading", { name: "Nichts gefunden" })).toBeVisible();
  await main.getByRole("button", { name: "Andere Suche" }).click();
  await expect(field).toHaveValue(`${word}xyz`);
  await expect(field).toBeFocused();
  await field.fill(word);
  await palette.getByRole("option", { name: "Alle Treffer anzeigen" }).click();

  // A hit leads to the task; going back returns to the same search.
  await tasks.getByRole("link", { name: /Nur im Kommentar/ }).click();
  await expect(taskPanel(page, "Nur im Kommentar")).toBeVisible();
  await page.goBack();
  await expect(header.getByRole("button", { name: `Suchen: ${word}` })).toBeVisible();
  await expect(tasks.getByRole("listitem")).toHaveCount(4);
});

test("„/“ opens the command search; typing and Enter open the task (V51)", async ({
  page,
  account,
}, testInfo) => {
  const word = `Basalt${testInfo.project.name}${String(Date.now()).slice(-7)}`;
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Befehle ${word}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  await account.api.post(`/api/projects/${projectId}/tasks`, {
    data: { title: `${word} prüfen` },
  });
  await page.goto("/planned");
  await expect(page.getByRole("banner").getByRole("button", { name: "Suchen" })).toBeVisible();
  await page.keyboard.press("/");
  const palette = page.getByRole("dialog", { name: "Suchen und Befehle" });
  // Typed only once the field has the focus: the first letters would go nowhere.
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.type(word);
  await expect(palette.getByRole("option", { name: new RegExp(`${word} prüfen`) })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(taskPanel(page, `${word} prüfen`)).toBeVisible();
  await expect(palette).toHaveCount(0);

  // A command: with the arrows to "Gehe zu Mein Tag", then Enter.
  await page.keyboard.press("Escape");
  await expect(taskPanel(page)).toHaveCount(0);
  await page.keyboard.press("Control+K");
  await expect(palette.getByRole("combobox")).toBeFocused();
  // The whole command: projects of other tests in this account may hold the words too.
  await page.keyboard.type("gehe zu mein tag");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/my-day$/);
});

test("„N“ opens „Neue Aufgabe“; in a field „n“ is a letter (V51)", async ({ page }) => {
  await page.goto("/my-day");
  const entry = page.getByRole("textbox", { name: "Neue Aufgabe für heute" });
  await expect(entry).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe", exact: true });
  await entry.focus();
  await page.keyboard.type("n");
  await expect(entry).toHaveValue("n");
  await expect(dialog).toHaveCount(0);
  await entry.fill("");
  await entry.blur();
  await page.keyboard.press("n");
  await expect(dialog).toBeVisible();
});

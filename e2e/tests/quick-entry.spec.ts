import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// B4 in the browser: the example of the specification in "Neue Aufgabe" makes a task with
// day, time, project and priority; "@" names the user, who has access to the project.

test("the quick entry reads day, time, #Projekt, @Person and !Priorität (B4)", async ({
  page,
  account,
}, testInfo) => {
  const name = `Kunde${testInfo.project.name}${String(Date.now())}`;
  const { id } = (await (
    await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  const first = account.name.split(" ")[0] ?? account.name;

  await page.goto("/planned");
  await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
  // The key "N" opens "Neue Aufgabe" on every page, also on a phone with a keyboard.
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "Neue Aufgabe" });
  const field = dialog.getByRole("textbox", { name: "Titel der neuen Aufgabe" });
  await field.fill(`morgen 9 Uhr Angebot schicken #${name} @${first} !hoch`);
  await expect(dialog.locator("[data-quick-part]")).toHaveCount(5);
  await expect(dialog).toHaveAccessibleDescription(new RegExp(name));
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
  await field.press("Enter");
  await expect(dialog.getByText(/gespeichert/)).toBeVisible();

  const board = (await (await account.api.get(`/api/projects/${id}/board`)).json()) as {
    tasks: {
      title: string;
      dueDate: string | null;
      dueAt: string | null;
      priority: string;
      assignees: { name: string }[];
    }[];
  };
  expect(board.tasks).toHaveLength(1);
  const [task] = board.tasks;
  expect(task).toMatchObject({ title: "Angebot schicken", priority: "HIGH" });
  expect(task?.dueAt).not.toBeNull();
  expect(task?.assignees.map((person) => person.name)).toEqual([account.name]);
});

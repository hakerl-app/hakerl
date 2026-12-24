import { expect, test } from "../support/fixtures.js";

// V59: on a phone a checklist item shows minutes only when it has some; "– Min." in every row
// read like a fault. Tapping the row brings the field, to set them and to take them away.

test("minutes of checklist items on a phone: only when set, and set by tapping the row", async ({
  page,
  account,
}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the phone has no pointer that hovers");
  const tag = String(Date.now());
  const { id: projectId } = (await (
    await account.api.post("/api/projects", {
      data: { name: `Minuten ${tag}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  const { id: taskId } = (await (
    await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title: "Router" } })
  ).json()) as { id: string };
  for (const title of ["Gerät bestellen", "Termin abstimmen"]) {
    await account.api.post(`/api/tasks/${taskId}/subtasks`, { data: { title } });
  }
  await page.goto(`/tasks/${taskId}`);
  const checklist = page.getByRole("region", { name: "Unteraufgaben" });
  await expect(checklist.getByRole("checkbox")).toHaveCount(2);
  // No item has minutes: the word stands nowhere.
  await expect(checklist.getByText("Min.", { exact: true })).toHaveCount(2);
  for (const unit of await checklist.getByText("Min.", { exact: true }).all()) {
    await expect(unit).toBeHidden();
  }

  // Tapping the row brings the field; the minutes are saved on leaving it.
  await checklist.getByRole("textbox", { name: "Titel der Unteraufgabe: Gerät bestellen" }).tap();
  const minutes = checklist.getByRole("textbox", { name: "Minuten für Gerät bestellen" });
  await expect(minutes).toBeVisible();
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().includes("/subtasks/"),
  );
  await minutes.tap();
  await minutes.fill("20");
  await minutes.press("Enter");
  await saved;
  await expect(checklist.getByText("noch 20 Min.")).toBeVisible();
  // Enter leaves the field: the item keeps "20 Min.", the other one shows nothing.
  await expect(minutes).not.toBeFocused();
  await expect(minutes).toBeVisible();
  await expect(minutes).toHaveValue("20");
  await expect(
    checklist.getByRole("textbox", { name: "Minuten für Termin abstimmen" }),
  ).toBeHidden();

  // Emptied, the minutes go, and so does the word.
  const removed = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().includes("/subtasks/"),
  );
  await minutes.tap();
  await minutes.fill("");
  await minutes.press("Enter");
  await removed;
  await expect(checklist.getByText(/noch \d+ Min\./)).toHaveCount(0);
  await expect(minutes).toBeHidden();
});

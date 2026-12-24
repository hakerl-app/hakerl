import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { unfoldDetails } from "../support/task.js";

// D6 for phase 15 (plan step 17): what Erika changes shows in Max's open task
// at once, without reloading it: a new own field and its value (A15), the estimate and time
// spent (A16), a further project (A17) and watching (D7). Max's page carries a mark; a reload
// would wipe it.

test("fields, time, further projects and watching show in a second window (D6)", async ({
  account,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "two windows side by side: once is enough");
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${String(Date.now())}`;
  const api = account.api;
  const me = (await (await api.get("/api/auth/me")).json()) as { id: string; name: string };
  const directory = (await (await api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const project = async (name: string) => {
    const { id } = (await (
      await api.post("/api/projects", { data: { name: `${name} ${tag}`, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    expect(
      (
        await api.put(`/api/projects/${id}/shares`, {
          data: { users: [{ userId: maxId, role: "EDIT" }] },
        })
      ).status(),
    ).toBe(200);
    return id;
  };
  const projectId = await project("Live");
  const further = await project("Weiteres");
  const { id: taskId } = (await (
    await api.post(`/api/projects/${projectId}/tasks`, { data: { title: `Router ${tag}` } })
  ).json()) as { id: string };

  // Window B: Max, in a browser of his own, with the task open.
  const max = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  expect(
    (await max.request.post("/api/auth/login", { data: MEMBER, headers: CSRF })).status(),
  ).toBe(200);
  const other = await max.newPage();
  await other.goto(`/tasks/${taskId}`);
  await expect(other.locator("[data-task-place]")).toContainText(`Live ${tag}`);
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  const soon = { timeout: 5000 };

  // (1) A new own field of the project, then its value (A15).
  const fields = (await (
    await api.post(`/api/projects/${projectId}/fields`, { data: { name: "Phase", kind: "TEXT" } })
  ).json()) as { id: string }[];
  await unfoldDetails(other);
  await expect(other.getByRole("button", { name: "Phase hinzufügen" })).toBeVisible(soon);
  await api.patch(`/api/tasks/${taskId}`, { data: { fields: { [fields[0]?.id ?? ""]: "Bau" } } });
  await expect(other.getByRole("button", { name: /^Phase\s*:/ })).toContainText("Bau", soon);

  // (2) The estimate and time spent (A16).
  await api.patch(`/api/tasks/${taskId}`, { data: { estimateMinutes: 90 } });
  const time = other.getByRole("button", { name: /^Zeit\s*:/ });
  await expect(time).toContainText("1 Std. 30 Min.", soon);
  await api.post(`/api/tasks/${taskId}/time`, { data: { minutes: 30, day: "2026-12-01" } });
  await expect(time).toContainText("30 Min.", soon);
  await expect(time).toContainText("Erfasst", soon);

  // (3) A further project (A17).
  expect(
    (await api.post(`/api/tasks/${taskId}/projects`, { data: { projectId: further } })).status(),
  ).toBe(201);
  await expect(other.getByRole("button", { name: /^Auch in/ })).toContainText(
    `Weiteres ${tag}`,
    soon,
  );

  // (4) Watching (D7).
  await api.put(`/api/tasks/${taskId}/watch`);
  await expect(other.getByText(`Beobachtet von ${me.name}`)).toBeVisible(soon);

  expect(
    await other.evaluate(() => (window as unknown as { noReload?: boolean }).noReload === true),
  ).toBe(true);
  await max.close();
});

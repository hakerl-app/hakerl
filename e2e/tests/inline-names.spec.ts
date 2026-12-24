import { ADMIN, CSRF, expect, test } from "../support/fixtures.js";

// V60: every name that is changed in its row (the building block InlineName) takes the room
// of its row and is cut with "…" only when it does not fit; then the whole name stands as
// `title` and in the name of its button. On every page that has such names, at 1440 px and
// at 390 px, with a short name and with one of 60 characters (labels: 40, their longest).

test.use({ storageState: { cookies: [], origins: [] } });

test("names in the lists of the settings are cut only when they do not fit (V60)", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const phone = testInfo.project.name === "phone";
  if (!phone) await page.setViewportSize({ width: 1440, height: 900 });
  expect(
    (await page.request.post("/api/auth/login", { data: ADMIN, headers: CSRF })).status(),
  ).toBe(200);
  const api = page.request;
  const post = async (path: string, data: object) => {
    const answer = await api.post(path, { data, headers: CSRF });
    expect(answer.status(), `${path} ${await answer.text()}`).toBeLessThan(300);
    return (await answer.json()) as unknown;
  };
  // Told apart from the run of the other screen size; still short.
  const mark = phone ? "P" : "D";
  const stamp = String(Date.now() % 100_000);
  // A long name as people write them: with spaces.
  const long = (start: string, size = 60) =>
    `${start} ${stamp}${mark} für die Prüfung, ob ein langer Name gekürzt wird`
      .slice(0, size)
      .trim();

  const { id: projectId } = (await post("/api/projects", {
    name: `Namen ${stamp}${mark}`,
    visibility: "PRIVATE",
  })) as { id: string };
  const { id: taskId } = (await post(`/api/projects/${projectId}/tasks`, {
    title: "Router tauschen",
  })) as { id: string };

  const pages: { path: string; short: string; long: string }[] = [];
  const add = async (
    path: string,
    short: string,
    longName: string,
    make: (name: string) => Promise<unknown>,
  ) => {
    await make(short);
    await make(longName);
    pages.push({ path, short, long: longName });
  };
  await add(`/projects/${projectId}/settings`, `Phase ${mark}`, long("Phase"), (name) =>
    post(`/api/projects/${projectId}/fields`, { name, kind: "TEXT" }),
  );
  await add("/folders", `Fruit ${mark}${stamp}`, long("Ordner"), (name) =>
    post("/api/folders", { name }),
  );
  await add("/filters", `Heute ${mark}${stamp}`, long("Filter"), (name) =>
    post("/api/saved-filters", { name, filter: {} }),
  );
  await add("/settings/teams", `Technik ${mark}${stamp}`, long("Team"), (name) =>
    post("/api/teams", { name }),
  );
  let code = 0;
  await add("/settings/customers", `Zeller ${mark}${stamp}`, long("Kunde"), (name) => {
    code += 1;
    return post("/api/customers", { name, code: `N${stamp}${mark}${String(code)}` });
  });
  await add("/settings/labels", `Rot ${mark}${stamp}`, long("Label", 40), (name) =>
    post("/api/labels", { name, color: "rot" }),
  );
  await add("/settings/templates", `Neuer Kunde ${mark}`, long("Vorlage"), (name) =>
    post("/api/project-templates", { projectId, name }),
  );
  let person = 0;
  await add("/settings/users", `Eva Kurz ${mark}${stamp}`, long("Person"), (name) => {
    person += 1;
    return post("/api/users", {
      email: `namen-${stamp}-${mark.toLowerCase()}-${String(person)}@example.com`,
      name,
    });
  });
  // A task template too: the same page as the project templates.
  await post("/api/task-templates", { taskId, name: `Kurz ${mark}` });

  const text = (name: string) =>
    page
      .getByRole("button", { name: `Name ändern: ${name}`, exact: true })
      .locator("[data-inline-name]");
  const isCut = (name: string) =>
    text(name).evaluate((element) => element.scrollWidth > element.clientWidth);

  for (const entry of pages) {
    await page.goto(entry.path);
    await expect(text(entry.short)).toBeVisible();
    expect(await isCut(entry.short), `${entry.path}: „${entry.short}“ is cut`).toBe(false);
    await expect(text(entry.long)).toHaveAttribute("title", entry.long);
    if (phone) {
      expect(await isCut(entry.long), `${entry.path}: „${entry.long}“ is not cut`).toBe(true);
    }
    if (await isCut(entry.long)) {
      await expect(text(entry.long)).toHaveCSS("text-overflow", "ellipsis");
    }
  }
  await page.goto("/settings/templates");
  expect(await isCut(`Kurz ${mark}`)).toBe(false);
});

// What the test made goes again: labels, teams, customers and people are shared by the whole
// system, and the other tests of the admin count on the example data.
test.afterEach(async ({ page }, testInfo) => {
  const mark = testInfo.project.name === "phone" ? "P" : "D";
  const mine = (name: string) => new RegExp(`\\d+${mark}\\b|${mark}\\d+$| ${mark}$`).test(name);
  const api = page.request;
  const list = async (path: string) =>
    (await (await api.get(path)).json()) as { id: string; name: string }[];
  const drop = async (path: string, items: { id: string; name: string }[]) => {
    for (const item of items.filter((entry) => mine(entry.name))) {
      await api.delete(`${path}/${item.id}`, { headers: CSRF });
    }
  };
  await drop("/api/folders", await list("/api/folders"));
  await drop("/api/saved-filters", await list("/api/saved-filters"));
  await drop("/api/teams", await list("/api/teams"));
  await drop("/api/labels", await list("/api/labels"));
  await drop("/api/project-templates", await list("/api/project-templates"));
  await drop("/api/task-templates", await list("/api/task-templates"));
  for (const customer of (await list("/api/customers")).filter((entry) => mine(entry.name))) {
    await api.patch(`/api/customers/${customer.id}`, {
      data: { status: "ARCHIVED" },
      headers: CSRF,
    });
  }
  for (const user of (await list("/api/users")).filter((entry) => mine(entry.name))) {
    await api.patch(`/api/users/${user.id}`, { data: { disabled: true }, headers: CSRF });
  }
  for (const project of (await list("/api/projects")).filter((entry) => mine(entry.name))) {
    await api.post(`/api/projects/${project.id}/archive`, { headers: CSRF });
  }
});

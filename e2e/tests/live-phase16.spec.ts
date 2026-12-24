import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";

// D6 for phase 16 (plan step 10): what Erika changes in the settings of a
// project shows at once in Max's open settings of it, without reloading: a new button (E4), a
// new rule (E3) and the form (E5). Max's page carries a mark; a reload would wipe it.

test("buttons, rules and the form show in a second window (D6)", async ({
  account,
  browser,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "two windows side by side: once is enough");
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${String(Date.now())}`;
  const api = account.api;
  const directory = (await (await api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const maxId = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const { id: projectId } = (await (
    await api.post("/api/projects", { data: { name: `Abläufe ${tag}`, visibility: "PRIVATE" } })
  ).json()) as { id: string };
  expect(
    (
      await api.put(`/api/projects/${projectId}/shares`, {
        data: { users: [{ userId: maxId, role: "READ" }] },
      })
    ).status(),
  ).toBe(200);

  // Window B: Max, in a browser of his own, with the settings open.
  const max = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    storageState: { cookies: [], origins: [] },
  });
  expect(
    (await max.request.post("/api/auth/login", { data: MEMBER, headers: CSRF })).status(),
  ).toBe(200);
  const other = await max.newPage();
  await other.goto(`/projects/${projectId}/settings`);
  const buttons = other.getByRole("region", { name: "Buttons" });
  const rules = other.getByRole("region", { name: "Regeln" });
  const form = other.getByRole("region", { name: "Formular" });
  await expect(buttons.getByRole("heading", { name: "Noch keine Buttons" })).toBeVisible();
  await expect(rules.getByRole("heading", { name: "Noch keine Regeln" })).toBeVisible();
  await expect(form.getByRole("heading", { name: "Noch kein Formular" })).toBeVisible();
  await other.evaluate(() => {
    (window as unknown as { noReload?: boolean }).noReload = true;
  });
  const soon = { timeout: 5000 };

  // (1) A button (E4).
  const button = await api.post(`/api/projects/${projectId}/buttons`, {
    data: { name: "Erledigt melden", steps: [{ kind: "CHECK_OFF" }] },
  });
  expect(button.status()).toBe(201);
  await expect(buttons).toContainText("Erledigt melden", soon);

  // (2) A rule (E3), then switched off.
  const rule = await api.post(`/api/projects/${projectId}/rules`, {
    data: {
      name: "Neu nach oben",
      trigger: { kind: "TASK_CREATED" },
      actions: [{ kind: "SET_PRIORITY", priority: "HIGH" }],
    },
  });
  expect(rule.status()).toBe(201);
  await expect(rules).toContainText("Neu nach oben", soon);
  await expect(rules).toContainText("An", soon);
  // The answer is the list of all rules of the project.
  const list = (await rule.json()) as { id: string; name: string }[];
  const ruleId = list.find((entry) => entry.name === "Neu nach oben")?.id ?? "";
  expect((await api.patch(`/api/rules/${ruleId}`, { data: { enabled: false } })).status()).toBe(
    200,
  );
  await expect(rules).toContainText("Aus", soon);

  // (3) The form (E5): set up, then switched off.
  const body = {
    enabled: true,
    title: `IT-Anfrage ${tag}`,
    intro: "",
    askDescription: true,
    askDue: false,
    assigneeId: null,
    columnId: null,
    labelIds: [],
  };
  expect((await api.put(`/api/projects/${projectId}/form`, { data: body })).status()).toBe(200);
  await expect(form).toContainText(`IT-Anfrage ${tag}`, soon);
  await expect(form).toContainText("Das Formular ist an.", soon);
  expect(
    (
      await api.put(`/api/projects/${projectId}/form`, { data: { ...body, enabled: false } })
    ).status(),
  ).toBe(200);
  await expect(form).toContainText("Das Formular ist aus.", soon);

  expect(
    await other.evaluate(() => (window as unknown as { noReload?: boolean }).noReload === true),
  ).toBe(true);
  await max.close();
});

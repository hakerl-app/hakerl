import type { ButtonRunResult, FormView, ProjectFormInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RuleRunsService } from "../src/automation/rule-runs.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Visibility across buttons, rules and the form (plan step 11). Anna owns the
// private project "Geheimprojekt" with the button "Geheimknopf", the rule "Geheimregel" and a
// form. Max owns "Vertrieb", where Anna may edit; a task of "Geheimprojekt" stands there too
// (A17). Sara has no access to anything and only has the address of the form. Neither learns
// anything of "Geheimprojekt": not through the form, an error, a button or a rule. Max's
// changes set off no rule that acts in "Geheimprojekt", and his buttons name only "Vertrieb".

type Who = "anna" | "max" | "sara";

const SECRET_PROJECT = "Geheimprojekt";
const SECRET_BUTTON = "Geheimknopf";
const SECRET_RULE = "Geheimregel";
const UNKNOWN = "0194d6f0-0000-7000-8000-000000000000";

let t: TestApp;
let runs: RuleRunsService;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let home: string;
let homeColumns: string[];
let sales: string;
let salesColumns: string[];
let taskId: string;
let urgent: string;
let secretButton: string;
let secretRule: string;
let token: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
/** Nothing of Anna's project in an answer: not its name, id, columns, button or rule. */
const hidesHome = (body: unknown) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  for (const secret of [
    SECRET_PROJECT,
    SECRET_BUTTON,
    SECRET_RULE,
    home,
    secretButton,
    secretRule,
    ...homeColumns,
  ]) {
    expect(text).not.toContain(secret);
  }
};
const columnsOf = async (who: Who, projectId: string) =>
  (
    (await as(who).get(`/api/projects/${projectId}/board`).expect(200)).body as {
      columns: { id: string }[];
    }
  ).columns.map((column) => column.id);
/** The same answer as for something that does not exist at all. */
const sameAsUnknown = (
  known: { status: number; body: unknown },
  unknown: { status: number; body: unknown },
) => {
  expect(known.status).toBe(unknown.status);
  expect(known.body).toEqual(unknown.body);
};

beforeAll(async () => {
  t = await createTestApp();
  runs = t.app.get(RuleRunsService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  const names: Record<Who, string> = { anna: "Anna Kern", max: "Max Steiner", sara: "Sara Vogel" };
  for (const who of Object.keys(names) as Who[]) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: names[who] })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  home = (
    await as("anna")
      .post("/api/projects", { name: SECRET_PROJECT, visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  homeColumns = await columnsOf("anna", home);
  sales = (
    await as("max").post("/api/projects", { name: "Vertrieb", visibility: "PRIVATE" }).expect(201)
  ).body.id as string;
  salesColumns = await columnsOf("max", sales);
  await as("max")
    .put(`/api/projects/${sales}/shares`, { users: [{ userId: ids.anna, role: "EDIT" }] })
    .expect(200);
  urgent = (await as("anna").post("/api/labels", { name: "Dringend", color: "rot" }).expect(201))
    .body.id as string;
  taskId = (
    await as("anna").post(`/api/projects/${home}/tasks`, { title: "Router tauschen" }).expect(201)
  ).body.id as string;
  await as("anna").post(`/api/tasks/${taskId}/projects`, { projectId: sales }).expect(201);

  await as("anna")
    .post(`/api/projects/${home}/buttons`, {
      name: SECRET_BUTTON,
      steps: [{ kind: "MOVE_TO_COLUMN", columnId: homeColumns[1] }],
    })
    .expect(201);
  secretButton = (await t.prisma.projectButton.findFirstOrThrow({ where: { projectId: home } })).id;
  await as("anna")
    .post(`/api/projects/${home}/rules`, {
      name: SECRET_RULE,
      trigger: { kind: "LABEL_ADDED", labelId: urgent },
      actions: [
        { kind: "SET_PRIORITY", priority: "HIGH" },
        { kind: "MOVE_TO_COLUMN", columnId: homeColumns[2] },
      ],
    })
    .expect(201);
  secretRule = (await t.prisma.projectRule.findFirstOrThrow({ where: { projectId: home } })).id;
  token = (
    (
      await as("anna")
        .put(`/api/projects/${home}/form`, {
          enabled: true,
          title: "IT-Anfrage",
          intro: "Was brauchst du?",
          askDescription: true,
          askDue: true,
          assigneeId: null,
          columnId: homeColumns[1],
          labelIds: [urgent],
        })
        .expect(200)
    ).body as ProjectFormInfo
  ).token!;
});

afterAll(async () => {
  await t.close();
});

describe("Sara, without access, and the form (E5)", () => {
  it("reads and sends the form without learning anything of the project", async () => {
    const view = (await as("sara").get(`/api/forms/${token}`).expect(200)).body as FormView;
    expect(view).toEqual({
      title: "IT-Anfrage",
      intro: "Was brauchst du?",
      askDescription: true,
      askDue: true,
    });
    const sent = await as("sara")
      .post(`/api/forms/${token}`, { title: "Neuer Laptop", due: "2030-01-10" })
      .expect(201);
    expect(Object.keys(sent.body as object).sort()).toEqual(["createdAt", "title"]);
    hidesHome(sent.body);
    // Wrong input, a wrong date, too many requests: no answer names the project.
    hidesHome((await as("sara").post(`/api/forms/${token}`, { title: "" }).expect(400)).body);
    hidesHome(
      (await as("sara").post(`/api/forms/${token}`, { title: "A", due: "2030-02-30" }).expect(400))
        .body,
    );
    for (let index = 0; index < 4; index += 1) {
      await as("sara")
        .post(`/api/forms/${token}`, { title: `Anfrage ${index}` })
        .expect(201);
    }
    hidesHome(
      (await as("sara").post(`/api/forms/${token}`, { title: "Zu viel" }).expect(429)).body,
    );

    // Afterwards Sara finds nothing of it anywhere.
    for (const path of [
      "/api/search?q=Laptop",
      "/api/views/assigned",
      "/api/notifications",
      "/api/export?format=json",
      "/api/me/data-export",
    ]) {
      const answer = await as("sara").get(path).expect(200);
      hidesHome(answer.body ?? answer.text);
      expect(JSON.stringify(answer.body ?? answer.text)).not.toContain("Was brauchst du?");
    }
    const made = await t.prisma.task.findFirstOrThrow({ where: { title: "Neuer Laptop" } });
    await as("sara").get(`/api/tasks/${made.id}`).expect(404);
    await as("sara").get(`/api/tasks/${made.id}/history`).expect(404);
  });

  it("gets the same answer for a form that is off, renewed or gone as for none at all", async () => {
    const unknownToken = "A".repeat(32);
    const none = await as("sara").get(`/api/forms/${unknownToken}`);
    const noneSent = await as("sara").post(`/api/forms/${unknownToken}`, { title: "X" });
    expect(none.status).toBe(404);

    await as("anna").post(`/api/projects/${home}/form/new-address`).expect(200);
    sameAsUnknown(await as("sara").get(`/api/forms/${token}`), none);
    sameAsUnknown(await as("sara").post(`/api/forms/${token}`, { title: "X" }), noneSent);

    const renewed = (await as("anna").get(`/api/projects/${home}/form`).expect(200))
      .body as ProjectFormInfo;
    await as("anna")
      .put(`/api/projects/${home}/form`, {
        enabled: false,
        title: renewed.title,
        intro: renewed.intro,
        askDescription: renewed.askDescription,
        askDue: renewed.askDue,
        assigneeId: renewed.assigneeId,
        columnId: renewed.columnId,
        labelIds: renewed.labelIds,
      })
      .expect(200);
    sameAsUnknown(await as("sara").get(`/api/forms/${renewed.token}`), none);
    await as("anna")
      .put(`/api/projects/${home}/form`, { ...renewed, token: undefined, enabled: true })
      .expect(200);
    expect((await as("sara").get(`/api/forms/${renewed.token}`)).status).toBe(200);
    await as("anna").post(`/api/projects/${home}/archive`).expect(200);
    sameAsUnknown(await as("sara").get(`/api/forms/${renewed.token}`), none);
  });
});

describe("Sara and the buttons and rules of a project she does not see (E3, E4)", () => {
  it("gets the same answer as for buttons, rules, forms and projects that do not exist", async () => {
    const pairs: [string, string, object?][] = [
      [`GET /api/projects/${home}/buttons`, `GET /api/projects/${UNKNOWN}/buttons`],
      [`GET /api/projects/${home}/rules`, `GET /api/projects/${UNKNOWN}/rules`],
      [`GET /api/projects/${home}/form`, `GET /api/projects/${UNKNOWN}/form`],
      [`PATCH /api/buttons/${secretButton}`, `PATCH /api/buttons/${UNKNOWN}`, { name: "X" }],
      [`DELETE /api/buttons/${secretButton}`, `DELETE /api/buttons/${UNKNOWN}`],
      [`PATCH /api/rules/${secretRule}`, `PATCH /api/rules/${UNKNOWN}`, { enabled: false }],
      [`DELETE /api/rules/${secretRule}`, `DELETE /api/rules/${UNKNOWN}`],
      [
        `POST /api/projects/${home}/form/new-address`,
        `POST /api/projects/${UNKNOWN}/form/new-address`,
      ],
    ];
    const call = (line: string, body?: object) => {
      const [method, path] = line.split(" ") as [string, string];
      const client = as("sara");
      if (method === "GET") return client.get(path);
      if (method === "DELETE") return client.del(path);
      if (method === "PATCH") return client.patch(path, body ?? {});
      return client.post(path, body ?? {});
    };
    for (const [known, unknown, body] of pairs) {
      const a = await call(known, body);
      const b = await call(unknown, body);
      expect(a.status, known).toBe(404);
      sameAsUnknown(a, b);
    }
    // Pressing a button on a task she does not see: the same as an unknown task.
    sameAsUnknown(
      await as("sara").post(`/api/tasks/${taskId}/buttons/${secretButton}/run`),
      await as("sara").post(`/api/tasks/${UNKNOWN}/buttons/${secretButton}/run`),
    );
    // Nothing changed.
    expect(await t.prisma.projectRule.count({ where: { id: secretRule, enabled: true } })).toBe(1);
    expect(await t.prisma.projectButton.count({ where: { id: secretButton } })).toBe(1);
  });
});

describe("Max, who sees the task only through „Vertrieb“ (A17)", () => {
  it("presses only the buttons of „Vertrieb“; the answer names no other project", async () => {
    // Anna's button is "not found" for Max, as is an unknown one.
    sameAsUnknown(
      await as("max").post(`/api/tasks/${taskId}/buttons/${secretButton}/run`),
      await as("max").post(`/api/tasks/${taskId}/buttons/${UNKNOWN}/run`),
    );
    await as("max").get(`/api/projects/${home}/buttons`).expect(404);
    await as("max").get(`/api/projects/${home}/rules`).expect(404);
    await as("max").get(`/api/projects/${home}/form`).expect(404);

    await as("max")
      .post(`/api/projects/${sales}/buttons`, {
        name: "Weiter",
        steps: [
          { kind: "MOVE_TO_COLUMN", columnId: salesColumns[1] },
          { kind: "SET_PRIORITY", priority: "LOW" },
        ],
      })
      .expect(201);
    const own = await t.prisma.projectButton.findFirstOrThrow({ where: { projectId: sales } });
    const result = (await as("max").post(`/api/tasks/${taskId}/buttons/${own.id}/run`).expect(200))
      .body as ButtonRunResult;
    hidesHome(result);
    expect(result.task.columnId).toBe(salesColumns[1]);
    // On the board of "Geheimprojekt" the task stays where it was.
    const stored = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(stored.columnId).toBe(homeColumns[0]);
    hidesHome((await as("max").get(`/api/tasks/${taskId}/history`).expect(200)).body);
  });

  it("sets off no rule that acts in „Geheimprojekt“ with his changes", async () => {
    await as("max")
      .patch(`/api/tasks/${taskId}`, { labelIds: [urgent] })
      .expect(200);
    await runs.run();
    // The rule ran as Max, who may not edit "Geheimprojekt": it did nothing.
    const stored = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(stored.priority).toBe("NONE");
    expect(stored.columnId).toBe(homeColumns[0]);
    const rule = await t.prisma.projectRule.findUniqueOrThrow({ where: { id: secretRule } });
    expect(rule.lastError).toMatchObject({ reason: "NO_RIGHT" });
    for (const path of [
      `/api/tasks/${taskId}`,
      `/api/tasks/${taskId}/history`,
      "/api/notifications",
      `/api/projects/${sales}/board`,
    ]) {
      hidesHome((await as("max").get(path).expect(200)).body);
    }
  });

  it("reads changes of Anna's rule without its name, and his own rules ignore the task", async () => {
    await as("max")
      .post(`/api/projects/${sales}/rules`, {
        name: "Vertrieb dringend",
        trigger: { kind: "LABEL_ADDED", labelId: urgent },
        actions: [{ kind: "SET_DUE", days: 1 }],
      })
      .expect(201);
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { labelIds: [urgent] })
      .expect(200);
    await runs.run();
    const stored = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(stored.priority).toBe("HIGH");
    // A rule belongs to the home project of a task: the rule of "Vertrieb" did not run.
    expect(stored.dueDate).toBeNull();
    const history = (await as("max").get(`/api/tasks/${taskId}/history`).expect(200)).body as {
      entries: { field: string | null; via: { kind: string; name: string | null } | null }[];
    };
    expect(history.entries.find((entry) => entry.field === "priority")?.via).toEqual({
      kind: "RULE",
      name: null,
    });
    hidesHome(history);
    const annas = (await as("anna").get(`/api/tasks/${taskId}/history`).expect(200)).body as {
      entries: { field: string | null; via: { kind: string; name: string | null } | null }[];
    };
    expect(annas.entries.find((entry) => entry.field === "priority")?.via).toEqual({
      kind: "RULE",
      name: SECRET_RULE,
    });
  });
});

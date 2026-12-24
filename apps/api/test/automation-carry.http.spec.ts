import type {
  BoardInfo,
  DataExport,
  ExportFile,
  ProjectButtonInfo,
  ProjectFormInfo,
  ProjectInfo,
  ProjectRuleInfo,
  ProjectTemplateContent,
  ProjectTemplateInfo,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Buttons (E4), rules (E3) and the form (E5) when a project is copied (C5), kept as a template
// (E2), exported (F1) and in the data export (I6), plan step 10. Columns go by
// their place, people only with "Personen übernehmen", labels while they are there; the form
// never comes along. Cast: Anna owns "Onboarding", Max may edit it, Lena may read it. Sara has
// no access and fills the form in.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let home: string;
let columns: BoardInfo["columns"];
let technik: string;
let kunde: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const open = () => columns.filter((column) => !column.done);

const buttonsOf = async (projectId: string) =>
  (await as("anna").get(`/api/projects/${projectId}/buttons`).expect(200))
    .body as ProjectButtonInfo[];
const rulesOf = async (projectId: string) =>
  (await as("anna").get(`/api/projects/${projectId}/rules`).expect(200)).body as ProjectRuleInfo[];
const columnsOf = async (projectId: string, who: Who = "anna") =>
  ((await as(who).get(`/api/projects/${projectId}/board`).expect(200)).body as BoardInfo).columns;
const brief = (entries: readonly (ProjectButtonInfo | ProjectRuleInfo)[]) =>
  entries.map((entry) =>
    "steps" in entry
      ? { name: entry.name, steps: entry.steps }
      : { name: entry.name, trigger: entry.trigger, actions: entry.actions, on: entry.enabled },
  );

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  const names: Record<Who, string> = {
    anna: "Anna Kern",
    max: "Max Steiner",
    lena: "Lena Berg",
    sara: "Sara Vogel",
  };
  for (const who of Object.keys(names) as Who[]) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: names[who] })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  home = (
    await as("anna")
      .post("/api/projects", { name: "Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await as("anna")
    .put(`/api/projects/${home}/shares`, {
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
  columns = await columnsOf(home);
  technik = (await as("anna").post("/api/labels", { name: "Technik", color: "blau" }).expect(201))
    .body.id as string;
  kunde = (await as("anna").post("/api/labels", { name: "Kunde", color: "rot" }).expect(201)).body
    .id as string;

  const second = open()[1]!.id;
  await as("anna")
    .post(`/api/projects/${home}/buttons`, {
      name: "Übergeben",
      steps: [
        { kind: "ASSIGN", userId: ids.max },
        { kind: "MOVE_TO_COLUMN", columnId: second },
        { kind: "ADD_LABEL", labelId: technik },
        { kind: "REMOVE_LABEL", labelId: kunde },
      ],
    })
    .expect(201);
  await as("anna")
    .post(`/api/projects/${home}/buttons`, {
      name: "Nur Max",
      steps: [{ kind: "ASSIGN", userId: ids.max }],
    })
    .expect(201);
  await as("anna")
    .post(`/api/projects/${home}/rules`, {
      name: "Dringend",
      trigger: { kind: "LABEL_ADDED", labelId: technik },
      actions: [
        { kind: "SET_PRIORITY", priority: "HIGH" },
        { kind: "ASSIGN", userId: ids.max },
      ],
    })
    .expect(201);
  await as("anna")
    .post(`/api/projects/${home}/rules`, {
      name: "Für Max",
      trigger: { kind: "ASSIGNED", userId: ids.max },
      actions: [{ kind: "COMMENT", body: "Bitte ansehen." }],
    })
    .expect(201);
  await as("anna")
    .post(`/api/projects/${home}/rules`, {
      name: "Weiter",
      trigger: { kind: "MOVED_TO_COLUMN", columnId: second },
      actions: [{ kind: "SET_DUE", days: 3 }],
      enabled: false,
    })
    .expect(201);
  await as("anna")
    .post(`/api/projects/${home}/rules`, {
      name: "Neu zugewiesen",
      trigger: { kind: "ASSIGNED", userId: null },
      actions: [{ kind: "ADD_LABEL", labelId: kunde }],
    })
    .expect(201);
  await as("anna")
    .put(`/api/projects/${home}/form`, {
      enabled: true,
      title: "IT-Anfrage",
      intro: "",
      askDescription: true,
      askDue: false,
      assigneeId: null,
      columnId: null,
      labelIds: [],
    })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

describe("a copy of a project (C5) with buttons and rules", () => {
  it("takes them along with the columns of the copy, without people and without the form", async () => {
    // The last error of a rule stays with the original.
    await t.prisma.projectRule.updateMany({
      where: { projectId: home, name: "Dringend" },
      data: { lastError: { kind: "ASSIGN", reason: "NO_RIGHT" }, lastErrorAt: new Date() },
    });
    const copy = (
      await as("lena").post(`/api/projects/${home}/copy`, { name: "Kopie" }).expect(201)
    ).body as ProjectInfo;
    const copied = await columnsOf(copy.id, "lena");
    const second = copied.filter((column) => !column.done)[1]!.id;
    expect(copied.map((column) => column.id)).not.toContain(open()[1]!.id);

    // Lena owns the copy alone: without „Personen übernehmen“ nobody else has access.
    await as("anna").get(`/api/projects/${copy.id}/buttons`).expect(404);
    const lena = (path: string) => as("lena").get(path).expect(200);
    const buttons = (await lena(`/api/projects/${copy.id}/buttons`)).body as ProjectButtonInfo[];
    const rules = (await lena(`/api/projects/${copy.id}/rules`)).body as ProjectRuleInfo[];
    expect(brief(buttons)).toEqual([
      {
        name: "Übergeben",
        steps: [
          { kind: "MOVE_TO_COLUMN", columnId: second },
          { kind: "ADD_LABEL", labelId: technik },
          { kind: "REMOVE_LABEL", labelId: kunde },
        ],
      },
    ]);
    expect(brief(rules)).toEqual([
      {
        name: "Dringend",
        trigger: { kind: "LABEL_ADDED", labelId: technik },
        actions: [{ kind: "SET_PRIORITY", priority: "HIGH" }],
        on: true,
      },
      {
        name: "Weiter",
        trigger: { kind: "MOVED_TO_COLUMN", columnId: second },
        actions: [{ kind: "SET_DUE", days: 3 }],
        on: false,
      },
      {
        name: "Neu zugewiesen",
        trigger: { kind: "ASSIGNED", userId: null },
        actions: [{ kind: "ADD_LABEL", labelId: kunde }],
        on: true,
      },
    ]);
    expect(rules.every((rule) => rule.lastError === null)).toBe(true);
    const form = (await lena(`/api/projects/${copy.id}/form`)).body as ProjectFormInfo;
    expect(form).toMatchObject({ enabled: false, token: null });
  });

  it("takes people along with „Personen übernehmen“, and leaves out deleted labels", async () => {
    await t.prisma.label.delete({ where: { id: kunde } });
    const copy = (
      await as("anna")
        .post(`/api/projects/${home}/copy`, { name: "Mit Personen", people: true })
        .expect(201)
    ).body as ProjectInfo;
    const second = (await columnsOf(copy.id)).filter((column) => !column.done)[1]!.id;
    expect(brief(await buttonsOf(copy.id))).toEqual([
      {
        name: "Übergeben",
        steps: [
          { kind: "ASSIGN", userId: ids.max },
          { kind: "MOVE_TO_COLUMN", columnId: second },
          { kind: "ADD_LABEL", labelId: technik },
        ],
      },
      { name: "Nur Max", steps: [{ kind: "ASSIGN", userId: ids.max }] },
    ]);
    expect((await rulesOf(copy.id)).map((rule) => rule.name)).toEqual([
      "Dringend",
      "Für Max",
      "Weiter",
    ]);
    expect((await rulesOf(copy.id))[0]?.actions).toEqual([
      { kind: "SET_PRIORITY", priority: "HIGH" },
      { kind: "ASSIGN", userId: ids.max },
    ]);
  });

  it("sets off no rule while the tasks are copied", async () => {
    const task = (
      await as("anna").post(`/api/projects/${home}/tasks`, { title: "Router" }).expect(201)
    ).body as { id: string };
    await as("anna")
      .patch(`/api/tasks/${task.id}`, { labelIds: [technik] })
      .expect(200);
    const before = await t.prisma.ruleRun.count();
    const copy = (
      await as("anna").post(`/api/projects/${home}/copy`, { name: "Ruhig" }).expect(201)
    ).body as ProjectInfo;
    expect(await t.prisma.ruleRun.count()).toBe(before);
    expect(await t.prisma.ruleRun.count({ where: { rule: { projectId: copy.id } } })).toBe(0);
  });
});

describe("a project template (E2) with buttons and rules", () => {
  async function keep(): Promise<ProjectTemplateInfo> {
    const list = (
      await as("anna")
        .post("/api/project-templates", { projectId: home, name: "Mit Abläufen" })
        .expect(201)
    ).body as ProjectTemplateInfo[];
    return list.find((entry) => entry.name === "Mit Abläufen")!;
  }
  const contentOf = async (id: string) =>
    (await t.prisma.projectTemplate.findUniqueOrThrow({ where: { id } }))
      .content as unknown as ProjectTemplateContent;

  it("keeps them with columns by place and without people", async () => {
    const template = await keep();
    const content = await contentOf(template.id);
    expect(content.buttons).toEqual([
      {
        name: "Übergeben",
        steps: [
          { kind: "MOVE_TO_COLUMN", column: 1 },
          { kind: "ADD_LABEL", labelId: technik },
          { kind: "REMOVE_LABEL", labelId: kunde },
        ],
      },
    ]);
    expect(content.rules).toEqual([
      {
        name: "Dringend",
        trigger: { kind: "LABEL_ADDED", labelId: technik },
        actions: [{ kind: "SET_PRIORITY", priority: "HIGH" }],
        enabled: true,
      },
      {
        name: "Weiter",
        trigger: { kind: "MOVED_TO_COLUMN", column: 1 },
        actions: [{ kind: "SET_DUE", days: 3 }],
        enabled: false,
      },
      {
        name: "Neu zugewiesen",
        trigger: { kind: "ASSIGNED", userId: null },
        actions: [{ kind: "ADD_LABEL", labelId: kunde }],
        enabled: true,
      },
    ]);
    expect(JSON.stringify(content)).not.toContain(ids.max);
    expect(JSON.stringify(content)).not.toContain("IT-Anfrage");
  });

  it("makes them in the new project; what names a deleted label is left out", async () => {
    const template = await keep();
    await t.prisma.label.delete({ where: { id: technik } });
    // A private template is Anna's alone.
    await as("max")
      .post(`/api/project-templates/${template.id}/apply`, { name: "Neu", start: "2026-12-21" })
      .expect(404);
    const project = (
      await as("anna")
        .post(`/api/project-templates/${template.id}/apply`, { name: "Neu", start: "2026-12-21" })
        .expect(201)
    ).body as ProjectInfo;
    const second = (await columnsOf(project.id)).filter((column) => !column.done)[1]!.id;
    expect(brief(await buttonsOf(project.id))).toEqual([
      {
        name: "Übergeben",
        steps: [
          { kind: "MOVE_TO_COLUMN", columnId: second },
          { kind: "REMOVE_LABEL", labelId: kunde },
        ],
      },
    ]);
    expect(brief(await rulesOf(project.id))).toEqual([
      {
        name: "Weiter",
        trigger: { kind: "MOVED_TO_COLUMN", columnId: second },
        actions: [{ kind: "SET_DUE", days: 3 }],
        on: false,
      },
      {
        name: "Neu zugewiesen",
        trigger: { kind: "ASSIGNED", userId: null },
        actions: [{ kind: "ADD_LABEL", labelId: kunde }],
        on: true,
      },
    ]);
    const form = (await as("anna").get(`/api/projects/${project.id}/form`).expect(200))
      .body as ProjectFormInfo;
    expect(form.token).toBeNull();
  });

  it("a template from before 1.9.0 without buttons and rules stays valid", async () => {
    const template = await keep();
    const { buttons: _buttons, rules: _rules, ...old } = await contentOf(template.id);
    await t.prisma.projectTemplate.update({ where: { id: template.id }, data: { content: old } });
    const project = (
      await as("anna")
        .post(`/api/project-templates/${template.id}/apply`, { name: "Alt", start: "2026-12-21" })
        .expect(201)
    ).body as ProjectInfo;
    expect(await buttonsOf(project.id)).toEqual([]);
    expect(await rulesOf(project.id)).toEqual([]);
  });
});

describe("the export (F1) and the data export (I6)", () => {
  it("the JSON export names buttons and rules in words, gone things as null", async () => {
    await t.prisma.label.delete({ where: { id: kunde } });
    const file = (await as("lena").get(`/api/projects/${home}/export?format=json`).expect(200))
      .body as ExportFile;
    const project = file.projects[0]!;
    const secondName = open()[1]!.name;
    expect(project.buttons).toEqual([
      {
        name: "Übergeben",
        steps: [
          { kind: "ASSIGN", person: "Max Steiner" },
          { kind: "MOVE_TO_COLUMN", column: secondName },
          { kind: "ADD_LABEL", label: "Technik" },
          { kind: "REMOVE_LABEL", label: null },
        ],
      },
      { name: "Nur Max", steps: [{ kind: "ASSIGN", person: "Max Steiner" }] },
    ]);
    expect(project.rules).toEqual([
      {
        name: "Dringend",
        enabled: true,
        trigger: { kind: "LABEL_ADDED", label: "Technik" },
        actions: [
          { kind: "SET_PRIORITY", priority: "HIGH" },
          { kind: "ASSIGN", person: "Max Steiner" },
        ],
      },
      {
        name: "Für Max",
        enabled: true,
        trigger: { kind: "ASSIGNED", person: "Max Steiner" },
        actions: [{ kind: "COMMENT", body: "Bitte ansehen." }],
      },
      {
        name: "Weiter",
        enabled: false,
        trigger: { kind: "MOVED_TO_COLUMN", column: secondName },
        actions: [{ kind: "SET_DUE", days: 3 }],
      },
      {
        name: "Neu zugewiesen",
        enabled: true,
        trigger: { kind: "ASSIGNED", anybody: true },
        actions: [{ kind: "ADD_LABEL", label: null }],
      },
    ]);
    expect(JSON.stringify(project)).not.toContain("IT-Anfrage");
    // A stranger exports nothing of the project.
    await as("sara").get(`/api/projects/${home}/export?format=json`).expect(404);
  });

  it("the data export names filled forms; without access only as a reference", async () => {
    const { token } = (await as("anna").get(`/api/projects/${home}/form`).expect(200))
      .body as ProjectFormInfo;
    await as("sara").post(`/api/forms/${token}`, { title: "Neuer Laptop" }).expect(201);
    await as("max").post(`/api/forms/${token}`, { title: "Drucker" }).expect(201);

    const sara = (await as("sara").get("/api/me/data-export").expect(200)).text;
    const theirs = JSON.parse(sara) as DataExport;
    expect(theirs.formRequests).toHaveLength(1);
    expect(theirs.formRequests?.[0]).toMatchObject({ withheld: true });
    expect(Object.keys(theirs.formRequests?.[0] ?? {}).sort()).toEqual([
      "createdAt",
      "id",
      "withheld",
    ]);
    expect(sara).not.toContain("IT-Anfrage");
    expect(sara).not.toContain("Onboarding");

    const max = JSON.parse(
      (await as("max").get("/api/me/data-export").expect(200)).text,
    ) as DataExport;
    expect(max.formRequests).toEqual([
      {
        id: expect.any(String),
        createdAt: expect.any(String),
        form: { title: "IT-Anfrage", project: { id: home, name: "Onboarding" } },
        task: {
          id: expect.any(String),
          title: "Drucker",
          project: { id: home, name: "Onboarding" },
        },
      },
    ]);
  });
});

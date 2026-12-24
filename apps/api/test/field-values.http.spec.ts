import type {
  ExportFile,
  ProjectFieldInfo,
  ProjectTemplateInfo,
  TaskDetails,
  TaskHistoryPage,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Values of own fields at a task (A15, spec 4.19, plan step 8): set
// with PATCH /api/tasks/:id, checked against the kind of the field, kept in the history, and
// carried along by a move, a series, a copy, a template and the export. Cast: Anna owns the
// project, Max may edit it, Lena may read it, Sara has no access.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;
let field: Record<"aufwand" | "notiz" | "status" | "termin", ProjectFieldInfo>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const setFields = (who: Who, fields: object, id = taskId) =>
  as(who).patch(`/api/tasks/${id}`, { fields });
const details = async (who: Who, id = taskId) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;
const option = (name: string) =>
  field.status.options.find((entry) => entry.name === name)?.id ?? "";

async function project(
  name: string,
  fields: object[],
): Promise<{ id: string; fields: ProjectFieldInfo[] }> {
  const id = (await as("anna").post("/api/projects", { name, visibility: "PRIVATE" }).expect(201))
    .body.id as string;
  let list: ProjectFieldInfo[] = [];
  for (const body of fields) {
    list = (await as("anna").post(`/api/projects/${id}/fields`, body).expect(201))
      .body as ProjectFieldInfo[];
  }
  return { id, fields: list };
}

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  ids.anna = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  ids.max = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  ids.lena = (await t.createUser({ email: "lena@example.com", name: "Lena Berg" })).id;
  ids.sara = (await t.createUser({ email: "sara@example.com", name: "Sara Vogel" })).id;
  for (const who of ["anna", "max", "lena", "sara"] as const) {
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const made = await project("Kunden-Onboarding", [
    { name: "Aufwand", kind: "NUMBER" },
    { name: "Notiz", kind: "TEXT" },
    { name: "Status", kind: "CHOICE", options: ["Offen", "Zugesagt"] },
    { name: "Termin", kind: "DATE" },
  ]);
  projectId = made.id;
  const [aufwand, notiz, status, termin] = made.fields;
  if (!aufwand || !notiz || !status || !termin) throw new Error("fields missing");
  field = { aufwand, notiz, status, termin };
  await as("anna")
    .put(`/api/projects/${projectId}/shares`, {
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
  taskId = (
    await as("anna")
      .post(`/api/projects/${projectId}/tasks`, { title: "Router tauschen" })
      .expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await t.close();
});

describe("values of own fields (A15)", () => {
  it("are set by editors, read by readers, and nothing for strangers", async () => {
    await setFields("max", {
      [field.aufwand.id]: 2.5,
      [field.notiz.id]: "  Bitte vorher anrufen ",
      [field.status.id]: option("Zugesagt"),
      [field.termin.id]: "2026-12-10",
    }).expect(200);
    expect((await details("lena")).fields).toEqual({
      [field.aufwand.id]: 2.5,
      [field.notiz.id]: "Bitte vorher anrufen",
      [field.status.id]: option("Zugesagt"),
      [field.termin.id]: "2026-12-10",
    });
    const board = (await as("lena").get(`/api/projects/${projectId}/board`).expect(200)).body as {
      tasks: { id: string; fields: Record<string, unknown> }[];
    };
    expect(board.tasks[0]?.fields[field.aufwand.id]).toBe(2.5);
    await setFields("lena", { [field.aufwand.id]: 3 }).expect(403);
    await setFields("sara", { [field.aufwand.id]: 3 }).expect(404);
    // null takes a value away; the others stay.
    await setFields("max", { [field.notiz.id]: null }).expect(200);
    expect(Object.keys((await details("anna")).fields ?? {})).toHaveLength(3);
  });

  it("refuses a value that does not fit its field, and a field of another project", async () => {
    for (const fields of [
      { [field.aufwand.id]: "viel" },
      { [field.aufwand.id]: 2_000_000_000 },
      { [field.notiz.id]: 5 },
      { [field.notiz.id]: "   " },
      { [field.notiz.id]: "x".repeat(501) },
      { [field.status.id]: ids.anna },
      { [field.status.id]: "Offen" },
      { [field.termin.id]: "10.12.2026" },
      { [field.termin.id]: "2026-02-30" },
    ]) {
      const refused = await setFields("anna", fields);
      expect(refused.status, JSON.stringify(fields)).toBe(400);
    }
    const other = await project("Intern", [{ name: "Aufwand", kind: "NUMBER" }]);
    const unknown = await setFields("anna", { [other.fields[0]?.id ?? ""]: 1 }).expect(400);
    expect(unknown.body).toMatchObject({ code: "UNKNOWN_FIELD" });
    expect((await details("anna")).fields).toEqual({});
  });

  it("names each change in the history, by field", async () => {
    await setFields("anna", { [field.aufwand.id]: 3, [field.status.id]: option("Offen") }).expect(
      200,
    );
    await setFields("max", { [field.status.id]: option("Zugesagt") }).expect(200);
    const page = (await as("anna").get(`/api/tasks/${taskId}/history`).expect(200))
      .body as TaskHistoryPage;
    expect(
      page.entries
        .filter((entry) => entry.field === "field")
        .map((entry) => [entry.before, entry.after]),
    ).toEqual([
      [
        { fieldId: field.status.id, name: "Status", value: "Offen" },
        { fieldId: field.status.id, name: "Status", value: "Zugesagt" },
      ],
      [
        { fieldId: field.status.id, name: "Status", value: null },
        { fieldId: field.status.id, name: "Status", value: "Offen" },
      ],
      [
        { fieldId: field.aufwand.id, name: "Aufwand", value: null },
        { fieldId: field.aufwand.id, name: "Aufwand", value: 3 },
      ],
    ]);
  });

  it("go along a move to fields of the same name and kind, a choice by the name of its value", async () => {
    await setFields("anna", {
      [field.aufwand.id]: 3,
      [field.notiz.id]: "Bleibt nicht",
      [field.status.id]: option("Zugesagt"),
      [field.termin.id]: "2026-12-10",
    }).expect(200);
    const other = await project("Intern", [
      { name: "aufwand", kind: "NUMBER" },
      { name: "Notiz", kind: "NUMBER" },
      { name: "Status", kind: "CHOICE", options: ["Zugesagt", "Abgelehnt"] },
    ]);
    await as("anna").patch(`/api/tasks/${taskId}`, { projectId: other.id }).expect(200);
    const [aufwand, , status] = other.fields;
    expect((await details("anna")).fields).toEqual({
      [aufwand?.id ?? ""]: 3,
      [status?.id ?? ""]: status?.options.find((entry) => entry.name === "Zugesagt")?.id,
    });
    // Fields and a move at once: first the move.
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { projectId, fields: { [field.aufwand.id]: 1 } })
      .expect(400);
  });

  it("go along a series, a copy, a project template and the export", async () => {
    await setFields("anna", { [field.aufwand.id]: 3, [field.status.id]: option("Offen") }).expect(
      200,
    );
    await as("anna")
      .patch(`/api/tasks/${taskId}`, {
        due: { date: "2026-12-10" },
        recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [4] },
      })
      .expect(200);
    const done = (await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200))
      .body as TaskDetails;
    expect((await details("anna", done.nextTask?.id ?? "")).fields).toEqual({
      [field.aufwand.id]: 3,
      [field.status.id]: option("Offen"),
    });

    const copy = (
      await as("anna").post(`/api/projects/${projectId}/copy`, { name: "Kopie" }).expect(201)
    ).body as { id: string };
    const copied = (await as("anna").get(`/api/projects/${copy.id}/fields`).expect(200))
      .body as ProjectFieldInfo[];
    // The done task and the next one of the series: two values each.
    expect(copied.map((entry) => [entry.name, entry.kind, entry.used])).toEqual([
      ["Aufwand", "NUMBER", 2],
      ["Notiz", "TEXT", 0],
      ["Status", "CHOICE", 2],
      ["Termin", "DATE", 0],
    ]);

    const templates = (
      await as("anna").post("/api/project-templates", { projectId, name: "Vorlage" }).expect(201)
    ).body as ProjectTemplateInfo[];
    const made = (
      await as("anna")
        .post(`/api/project-templates/${templates[0]?.id ?? ""}/apply`, {
          name: "Aus Vorlage",
          start: "2026-12-07",
        })
        .expect(201)
    ).body as { id: string };
    const fromTemplate = (await as("anna").get(`/api/projects/${made.id}/fields`).expect(200))
      .body as ProjectFieldInfo[];
    expect(fromTemplate.map((entry) => entry.name)).toEqual([
      "Aufwand",
      "Notiz",
      "Status",
      "Termin",
    ]);
    expect(fromTemplate.find((entry) => entry.name === "Aufwand")?.used).toBe(2);

    const file = JSON.parse(
      (await as("anna").get(`/api/projects/${projectId}/export?format=json`).expect(200)).text,
    ) as ExportFile;
    expect(file.projects[0]?.fields).toEqual([
      { name: "Aufwand", kind: "NUMBER", options: [] },
      { name: "Notiz", kind: "TEXT", options: [] },
      { name: "Status", kind: "CHOICE", options: ["Offen", "Zugesagt"] },
      { name: "Termin", kind: "DATE", options: [] },
    ]);
    expect(file.projects[0]?.tasks.map((task) => task.fields)).toContainEqual({
      Aufwand: 3,
      Status: "Offen",
    });
    const csv = (await as("anna").get(`/api/projects/${projectId}/export?format=csv`).expect(200))
      .text;
    expect(csv.split("\n")[0]).toContain("Feld: Aufwand");
    expect(csv.split("\n")[0]).toContain("Feld: Termin");
  });
});

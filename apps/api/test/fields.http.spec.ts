import type { ProjectFieldInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Own fields of a project (A15, spec 4.19, plan step 7): who reads the
// project reads its fields; who may edit it adds, renames, orders and deletes them. Cast: Anna
// owns the project, Max may edit it, Lena may read it, Sara has no access.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const fieldsOf = async (who: Who, project = projectId) =>
  (await as(who).get(`/api/projects/${project}/fields`).expect(200)).body as ProjectFieldInfo[];
const add = (who: Who, body: object, project = projectId) =>
  as(who).post(`/api/projects/${project}/fields`, body);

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
  projectId = (
    await as("anna")
      .post("/api/projects", { name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await as("anna")
    .put(`/api/projects/${projectId}/shares`, {
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

describe("own fields of a project (A15)", () => {
  it("needs a sign-in, and a stranger finds no project and no field", async () => {
    await get(t.app, `/api/projects/${projectId}/fields`).expect(401);
    await post(t.app, `/api/projects/${projectId}/fields`)
      .send({ name: "Aufwand", kind: "NUMBER" })
      .expect(401);
    await as("sara").get(`/api/projects/${projectId}/fields`).expect(404);
    await add("sara", { name: "Aufwand", kind: "NUMBER" }).expect(404);
    const [field] = (await add("anna", { name: "Aufwand", kind: "NUMBER" }).expect(201))
      .body as ProjectFieldInfo[];
    await patch(t.app, `/api/fields/${field?.id ?? ""}`)
      .send({ name: "x" })
      .expect(401);
    await as("sara")
      .patch(`/api/fields/${field?.id ?? ""}`, { name: "x" })
      .expect(404);
    await as("sara")
      .del(`/api/fields/${field?.id ?? ""}`)
      .expect(404);
    await as("sara").put(`/api/projects/${projectId}/fields/order`, { ids: [] }).expect(404);
    expect((await fieldsOf("anna")).map((entry) => entry.name)).toEqual(["Aufwand"]);
  });

  it("is read by readers and changed by editors, in its order", async () => {
    await add("lena", { name: "Aufwand", kind: "NUMBER" }).expect(403);
    await add("max", { name: "Aufwand", kind: "NUMBER" }).expect(201);
    await add("max", { name: "Notiz", kind: "TEXT" }).expect(201);
    await add("anna", {
      name: "Status beim Kunden",
      kind: "CHOICE",
      options: ["Offen", "Zugesagt"],
    }).expect(201);
    const list = await fieldsOf("lena");
    expect(list).toMatchObject([
      { name: "Aufwand", kind: "NUMBER", options: [], used: 0 },
      { name: "Notiz", kind: "TEXT", options: [] },
      {
        name: "Status beim Kunden",
        kind: "CHOICE",
        options: [{ name: "Offen" }, { name: "Zugesagt" }],
      },
    ]);
    const [aufwand, notiz, status] = list.map((field) => field.id);
    await as("lena")
      .put(`/api/projects/${projectId}/fields/order`, { ids: [status, notiz, aufwand] })
      .expect(403);
    const ordered = (
      await as("max")
        .put(`/api/projects/${projectId}/fields/order`, { ids: [status, notiz, aufwand] })
        .expect(200)
    ).body as ProjectFieldInfo[];
    expect(ordered.map((field) => field.name)).toEqual(["Status beim Kunden", "Notiz", "Aufwand"]);
    // Not every field, or one twice: refused.
    for (const wrong of [
      [status, notiz],
      [status, notiz, notiz],
      [status, notiz, aufwand, ids.anna],
    ]) {
      const refused = await as("max").put(`/api/projects/${projectId}/fields/order`, {
        ids: wrong,
      });
      expect(refused.status).toBe(400);
    }
  });

  it("refuses what does not fit: names, kinds, values of a choice, and more than 20", async () => {
    for (const body of [
      { name: "", kind: "TEXT" },
      { name: "x".repeat(61), kind: "TEXT" },
      { name: "Farbe", kind: "COLOR" },
      { name: "Status", kind: "CHOICE" },
      { name: "Status", kind: "CHOICE", options: [] },
      { name: "Status", kind: "CHOICE", options: ["Ja", "ja"] },
      { name: "Notiz", kind: "TEXT", options: ["Ja"] },
      {
        name: "Status",
        kind: "CHOICE",
        options: Array.from({ length: 51 }, (_, i) => `W${String(i)}`),
      },
    ]) {
      await add("anna", body).expect(400);
    }
    await add("anna", { name: "Aufwand", kind: "NUMBER" }).expect(201);
    const taken = await add("anna", { name: "aufwand", kind: "TEXT" }).expect(409);
    expect(taken.body).toMatchObject({ code: "FIELD_NAME_TAKEN" });
    for (let index = 1; index < 20; index += 1) {
      await add("anna", { name: `Feld ${String(index)}`, kind: "TEXT" }).expect(201);
    }
    const full = await add("anna", { name: "Feld 21", kind: "TEXT" }).expect(409);
    expect(full.body).toMatchObject({ code: "TOO_MANY_FIELDS" });
  });

  it("is only for projects with a board, not for lists and the inbox", async () => {
    const list = (
      await as("anna")
        .post("/api/projects", { name: "Einkauf", kind: "LIST", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body.id as string;
    for (const id of [list, inbox]) {
      const refused = await add("anna", { name: "Aufwand", kind: "NUMBER" }, id).expect(400);
      expect(refused.body).toMatchObject({ code: "NOT_A_BOARD" });
    }
  });

  it("renames a field and changes the values of a choice; a value that goes leaves every task", async () => {
    const [status] = (
      await add("anna", { name: "Status", kind: "CHOICE", options: ["Offen", "Zugesagt"] }).expect(
        201,
      )
    ).body as ProjectFieldInfo[];
    const [offen, zugesagt] = status?.options ?? [];
    const taskId = (
      await as("anna").post(`/api/projects/${projectId}/tasks`, { title: "Router" }).expect(201)
    ).body.id as string;
    await t.prisma.taskFieldValue.create({
      data: { taskId, fieldId: status?.id ?? "", optionId: zugesagt?.id ?? "" },
    });
    expect((await fieldsOf("anna"))[0]?.used).toBe(1);

    await as("lena")
      .patch(`/api/fields/${status?.id ?? ""}`, { name: "Stand" })
      .expect(403);
    const changed = (
      await as("max")
        .patch(`/api/fields/${status?.id ?? ""}`, {
          name: "Stand",
          options: [{ id: offen?.id, name: "Noch offen" }, { name: "Abgelehnt" }],
        })
        .expect(200)
    ).body as ProjectFieldInfo[];
    expect(changed[0]).toMatchObject({
      name: "Stand",
      options: [{ id: offen?.id, name: "Noch offen" }, { name: "Abgelehnt" }],
      used: 0,
    });
    expect(await t.prisma.taskFieldValue.count()).toBe(0);
    const unknown = await as("max")
      .patch(`/api/fields/${status?.id ?? ""}`, { options: [{ id: ids.anna, name: "X" }] })
      .expect(400);
    expect(unknown.body).toMatchObject({ code: "UNKNOWN_OPTION" });
    // A text has no values to choose from.
    const notiz = (
      (await add("anna", { name: "Notiz", kind: "TEXT" }).expect(201)).body as ProjectFieldInfo[]
    ).find((field) => field.name === "Notiz");
    await as("anna")
      .patch(`/api/fields/${notiz?.id ?? ""}`, { options: [{ name: "X" }] })
      .expect(400);
  });

  it("deletes a field with all its values", async () => {
    const [aufwand] = (await add("anna", { name: "Aufwand", kind: "NUMBER" }).expect(201))
      .body as ProjectFieldInfo[];
    const taskId = (
      await as("anna").post(`/api/projects/${projectId}/tasks`, { title: "Router" }).expect(201)
    ).body.id as string;
    await t.prisma.taskFieldValue.create({
      data: { taskId, fieldId: aufwand?.id ?? "", number: 3 },
    });
    await as("lena")
      .del(`/api/fields/${aufwand?.id ?? ""}`)
      .expect(403);
    await as("max")
      .del(`/api/fields/${aufwand?.id ?? ""}`)
      .expect(204);
    expect(await fieldsOf("anna")).toEqual([]);
    expect(await t.prisma.taskFieldValue.count()).toBe(0);
    await as("max")
      .del(`/api/fields/${aufwand?.id ?? ""}`)
      .expect(404);
  });

  it("keeps the rule of the database: one value per row, of the right column", async () => {
    const [aufwand] = (await add("anna", { name: "Aufwand", kind: "NUMBER" }).expect(201))
      .body as ProjectFieldInfo[];
    const taskId = (
      await as("anna").post(`/api/projects/${projectId}/tasks`, { title: "Router" }).expect(201)
    ).body.id as string;
    await expect(
      t.prisma.taskFieldValue.create({ data: { taskId, fieldId: aufwand?.id ?? "" } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.taskFieldValue.create({
        data: { taskId, fieldId: aufwand?.id ?? "", number: 1, text: "eins" },
      }),
    ).rejects.toThrow();
  });
});

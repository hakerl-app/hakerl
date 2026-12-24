import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Visibility across the new rules of phase 15 (plan step 16): Anna owns the
// project "Geheimprojekt" of the customer "Geheimkunde"; Max owns "Vertrieb", where Anna may
// edit; Sara sees nothing. A task of "Geheimprojekt" stands in "Vertrieb" too, with fields of
// both projects, an estimate, time spent and watchers. Max sees it in "Vertrieb", in "Mir
// zugewiesen", in the search and at the bell, but never "Geheimprojekt", its customer, its
// columns nor its fields. Sara sees nothing of it anywhere.

type Who = "chef" | "anna" | "max" | "sara";

const SECRET_PROJECT = "Geheimprojekt";
const SECRET_FIELD = "Budget-Geheim";
const SECRET_VALUE = "Streng-vertraulich";
const SECRET_CUSTOMER = "Geheimkunde";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let home: string;
let homeColumns: string[];
let secretCustomer: string;
let sales: string;
let salesColumns: string[];
let taskId: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
/**
 * Nothing of Anna's own project in an answer: not its name, its id, its customer, its columns
 * or its field.
 */
const hidesHome = (body: unknown) => {
  const text = JSON.stringify(body);
  expect(text).not.toContain(SECRET_PROJECT);
  expect(text).not.toContain(home);
  expect(text).not.toContain(SECRET_CUSTOMER);
  expect(text).not.toContain(SECRET_FIELD);
  expect(text).not.toContain(SECRET_VALUE);
  for (const column of homeColumns) expect(text).not.toContain(column);
};
const columnsOf = async (who: Who, projectId: string) =>
  (
    (await as(who).get(`/api/projects/${projectId}/board`).expect(200)).body as {
      columns: { id: string }[];
    }
  ).columns.map((column) => column.id);

beforeAll(async () => {
  // Webhooks are stored sealed with the secret of the server.
  process.env["APP_SECRET"] = "test-geheimnis-0123456789abcdef0123456789abcdef";
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  const names: Record<Who, string> = {
    chef: "Chef",
    anna: "Anna Kern",
    max: "Max Steiner",
    sara: "Sara Vogel",
  };
  for (const who of Object.keys(names) as Who[]) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: names[who],
        role: who === "chef" ? "ADMIN" : "MEMBER",
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  await as("chef").put("/api/system/webhooks", { enabled: true, internalHosts: [] }).expect(200);
  home = (
    await as("anna")
      .post("/api/projects", { name: SECRET_PROJECT, visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  secretCustomer = (
    await as("chef").post("/api/customers", { name: SECRET_CUSTOMER, code: "geh" }).expect(201)
  ).body.id as string;
  await as("anna").patch(`/api/projects/${home}`, { customerId: secretCustomer }).expect(200);
  homeColumns = await columnsOf("anna", home);
  sales = (
    await as("max").post("/api/projects", { name: "Vertrieb", visibility: "PRIVATE" }).expect(201)
  ).body.id as string;
  salesColumns = await columnsOf("max", sales);
  await as("max")
    .put(`/api/projects/${sales}/shares`, { users: [{ userId: ids.anna, role: "EDIT" }] })
    .expect(200);
  // Webhooks of Max and Sara for all their projects, before anything happens.
  for (const who of ["max", "sara"] as const) {
    await as(who)
      .post("/api/webhooks", {
        url: "https://hooks.example.com/hakerl/abcd",
        projectId: null,
        events: ["task.changed", "comment.created"],
        password: "ein-langes-passwort",
      })
      .expect(201);
  }

  const secretField = (
    await as("anna").post(`/api/projects/${home}/fields`, { name: SECRET_FIELD, kind: "TEXT" })
  ).body as { id: string }[];
  const stage = (
    await as("max").post(`/api/projects/${sales}/fields`, { name: "Stufe", kind: "TEXT" })
  ).body as { id: string }[];
  taskId = (
    await as("anna").post(`/api/projects/${home}/tasks`, { title: "Router tauschen" }).expect(201)
  ).body.id as string;
  await as("anna").post(`/api/tasks/${taskId}/projects`, { projectId: sales }).expect(201);
  await as("anna")
    .patch(`/api/tasks/${taskId}`, {
      due: { date: "2030-01-10", time: null },
      estimateMinutes: 120,
      assigneeIds: [ids.max],
      fields: { [secretField[0]?.id ?? ""]: SECRET_VALUE, [stage[0]?.id ?? ""]: "Angebot" },
    })
    .expect(200);
  await as("anna")
    .post(`/api/tasks/${taskId}/time`, { minutes: 30, day: "2026-12-01" })
    .expect(201);
  // A move on the board of its own project: the history keeps it, Max learns nothing of it.
  await as("anna")
    .patch(`/api/tasks/${taskId}`, { columnId: homeColumns[1], position: 0 })
    .expect(200);
  await as("anna").put(`/api/tasks/${taskId}/watch`).expect(200);
  await as("max").put(`/api/tasks/${taskId}/watch`).expect(200);
  await as("anna")
    .post(`/api/tasks/${taskId}/comments`, { body: "@Max Steiner bitte", mentionIds: [ids.max] })
    .expect(201);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

describe("visibility across phase 15 (A15, A16, A17, D7)", () => {
  it("shows Max the task in his project, without Anna's project or its fields", async () => {
    const task = (await as("max").get(`/api/tasks/${taskId}`).expect(200)).body as {
      projectName: string;
      columnId: string;
      customer: unknown;
      estimateMinutes: number;
      loggedMinutes: number;
      watchers: { name: string }[];
    };
    expect(task).toMatchObject({
      projectName: "Vertrieb",
      estimateMinutes: 120,
      loggedMinutes: 30,
    });
    expect(task.watchers.map((person) => person.name)).toEqual(["Anna Kern", "Max Steiner"]);
    // Its column there, and the customer of "Vertrieb": none.
    expect(salesColumns).toContain(task.columnId);
    expect(task.customer).toBeNull();
    hidesHome(task);
    for (const path of [
      `/api/projects/${sales}/board`,
      "/api/views/assigned",
      "/api/views/planned",
      "/api/search?q=Router",
      "/api/notifications",
      `/api/tasks/${taskId}/history`,
      `/api/tasks/${taskId}/time`,
      `/api/tasks/${taskId}/comments`,
      "/api/export?format=json",
      "/api/export?format=csv",
      "/api/me/data-export",
    ]) {
      const answer = await as("max").get(path).expect(200);
      hidesHome(answer.body ?? answer.text);
    }
    const assigned = (await as("max").get("/api/views/assigned").expect(200)).body as unknown[];
    expect(assigned).toHaveLength(1);
    const bell = (await as("max").get("/api/notifications").expect(200)).body as {
      type: string;
    }[];
    expect(bell.map((entry) => entry.type).sort()).toEqual(["ASSIGNED", "MENTIONED"]);
    await as("max").get(`/api/projects/${home}/board`).expect(404);
    await as("max").get(`/api/projects/${home}/fields`).expect(404);
  });

  it("filters Max's tasks by the customer he sees, never by that of Anna's project", async () => {
    const results = async (customer: string) => {
      const all = (
        await as("max")
          .post("/api/saved-filters", { name: `Kunde ${customer}`, filter: { customer } })
          .expect(201)
      ).body as { id: string; name: string }[];
      const id = all.find((entry) => entry.name === `Kunde ${customer}`)?.id ?? "";
      return (await as("max").get(`/api/saved-filters/${id}/tasks`).expect(200)).body as {
        id: string;
      }[];
    };
    // "Vertrieb" has no customer: for Max the task has none.
    expect(await results(secretCustomer)).toEqual([]);
    expect((await results("none")).map((task) => task.id)).toEqual([taskId]);
    // Anna sees her project: the task has its customer.
    const anna = (
      await as("anna")
        .post("/api/saved-filters", { name: "Geheim", filter: { customer: secretCustomer } })
        .expect(201)
    ).body as { id: string; name: string }[];
    const annaFilter = anna.find((entry) => entry.name === "Geheim")?.id ?? "";
    const annas = (await as("anna").get(`/api/saved-filters/${annaFilter}/tasks`).expect(200))
      .body as { id: string }[];
    expect(annas.map((task) => task.id)).toEqual([taskId]);
  });

  it("merges into the task for Max as he sees its customer, keeping his people", async () => {
    const other = (
      await as("chef").post("/api/customers", { name: "Anderer Kunde", code: "and" }).expect(201)
    ).body.id as string;
    const source = (
      await as("max")
        .post(`/api/projects/${sales}/tasks`, { title: "Angebot schreiben" })
        .expect(201)
    ).body.id as string;
    await as("max")
      .patch(`/api/tasks/${source}`, { customerId: other, assigneeIds: [ids.max] })
      .expect(200);
    // Max sees the task without a customer: the customer of Anna's project is no obstacle.
    const merged = await as("max")
      .post(`/api/ai/tasks/${taskId}/merge/${source}/apply`, {
        title: "Router tauschen",
        description: "",
        subtasks: [],
      })
      .expect(200);
    hidesHome(merged.body);
  });

  it("shows Sara nothing of it anywhere", async () => {
    await as("sara").get(`/api/tasks/${taskId}`).expect(404);
    await as("sara").get(`/api/tasks/${taskId}/history`).expect(404);
    await as("sara").get(`/api/tasks/${taskId}/time`).expect(404);
    await as("sara").get(`/api/tasks/${taskId}/people`).expect(404);
    await as("sara").put(`/api/tasks/${taskId}/watch`).expect(404);
    await as("sara").get(`/api/projects/${sales}/board`).expect(404);
    for (const path of [
      "/api/views/planned",
      "/api/search?q=Router",
      "/api/notifications",
      "/api/export?format=json",
      "/api/me/data-export",
    ]) {
      const answer = await as("sara").get(path).expect(200);
      expect(JSON.stringify(answer.body ?? answer.text)).not.toContain("Router tauschen");
    }
    const feed = (await as("sara").post("/api/calendar/feed", { scope: "VISIBLE" }).expect(201))
      .body as { url: string };
    const ics = await get(t.app, new URL(feed.url).pathname).expect(200);
    expect(ics.text).not.toContain("Router tauschen");
  });

  it("tells webhooks of Max only with his project, and Sara's none", async () => {
    await as("anna").patch(`/api/tasks/${taskId}`, { title: "Router tauschen, neu" }).expect(200);
    const rows = await t.prisma.webhookDelivery.findMany({
      where: { taskId },
      include: { webhook: { select: { ownerId: true } } },
    });
    expect(rows.some((row) => row.webhook.ownerId === ids.sara)).toBe(false);
    const max = rows.filter((row) => row.webhook.ownerId === ids.max);
    expect(max.length).toBeGreaterThan(0);
    expect(max.every((row) => row.projectId === sales)).toBe(true);
  });
});

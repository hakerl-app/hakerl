import {
  addDays,
  type CustomerOverview,
  type CustomerPage,
  dateInZone,
  type ViewTask,
  type Workload,
  workloadWeeks,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Customers (C17) and workload (C18), plan "Phase 20". Cast: Anna owns the
// private project "Netz" of the customer ACME and shares it with Max. Sara owns "Umzug"
// (customer Berger), which nobody else reads. Lena reads nothing of either.

type Who = "anna" | "max" | "sara" | "lena";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who | "acme" | "berger" | "netz" | "umzug", string>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object = {}) =>
    patch(t.app, path).set("Cookie", cookies[who]).send(body),
});
const today = () => dateInZone(new Date(), "Europe/Vienna");
const thisWeek = () => workloadWeeks(today())[0] ?? "";

async function project(who: Who, name: string, customerId: string): Promise<string> {
  const body = { name, visibility: "PRIVATE", customerId };
  return (await as(who).post("/api/projects", body).expect(201)).body.id as string;
}
async function task(
  who: Who,
  projectId: string,
  title: string,
  changes: object = {},
): Promise<string> {
  const { id } = (await as(who).post(`/api/projects/${projectId}/tasks`, { title }).expect(201))
    .body as { id: string };
  if (Object.keys(changes).length > 0) {
    await as(who).patch(`/api/tasks/${id}`, changes).expect(200);
  }
  return id;
}

const customers = async (who: Who) =>
  ((await as(who).get("/api/reports/customers").expect(200)).body as CustomerOverview[]).map(
    ({ name, open, overdue }) => [name, open, overdue],
  );
const page = async (who: Who, id: string) =>
  (await as(who).get(`/api/reports/customers/${id}`).expect(200)).body as CustomerPage;
const workload = async (who: Who) =>
  (await as(who).get("/api/reports/workload").expect(200)).body as Workload;
const rowOf = (table: Workload, name: string | null) =>
  table.rows.find((row) => (row.user?.name ?? null) === name);
const cell = async (who: Who, userId: string, key: string) =>
  (
    (await as(who).get("/api/reports/workload/tasks").query({ userId, cell: key }).expect(200))
      .body as ViewTask[]
  ).map((entry) => entry.title);

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const [who, name] of [
    ["anna", "Anna Kern"],
    ["max", "Max Steiner"],
    ["sara", "Sara Vogel"],
    ["lena", "Lena Berg"],
  ] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  await t.prisma.user.updateMany({ data: { timezone: "Europe/Vienna" } });
  ids.acme = (await t.prisma.customer.create({ data: { name: "ACME", code: "ACME" } })).id;
  ids.berger = (await t.prisma.customer.create({ data: { name: "Berger", code: "BER" } })).id;
  ids.netz = await project("anna", "Netz", ids.acme);
  ids.umzug = await project("sara", "Umzug", ids.berger);
  await as("anna")
    .put(`/api/projects/${ids.netz}/shares`, {
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.sara, role: "EDIT" },
      ],
    })
    .expect(200);
});

describe("customers (C17)", () => {
  it("lists every customer with the open and overdue tasks the reader sees", async () => {
    await task("anna", ids.netz, "Kabel", { due: { date: addDays(today(), -2) } });
    await task("anna", ids.netz, "Router");
    // The customer of the task itself counts, not the one of its project.
    await task("anna", ids.netz, "Für Berger", { customerId: ids.berger });
    await task("anna", ids.netz, "Fertig", { done: true });
    await task("sara", ids.umzug, "Kartons");

    expect(await customers("max")).toEqual([
      ["ACME", 2, 1],
      ["Berger", 1, 0],
    ]);
    expect(await customers("sara")).toEqual([
      ["ACME", 2, 1],
      ["Berger", 2, 0],
    ]);
    // The names are for everybody; the numbers are not.
    expect(await customers("lena")).toEqual([
      ["ACME", 0, 0],
      ["Berger", 0, 0],
    ]);
  });

  it("shows projects, tasks and time of a customer, and only what the reader sees", async () => {
    const cable = await task("anna", ids.netz, "Kabel", { due: { date: addDays(today(), 3) } });
    await task("anna", ids.netz, "Router", { due: { date: addDays(today(), -1) } });
    await task("anna", ids.netz, "Fertig", { done: true });
    await as("anna")
      .post(`/api/tasks/${cable}/time`, { minutes: 45, day: today(), note: "" })
      .expect(201);

    const seen = await page("max", ids.acme);
    expect(seen.customer.name).toBe("ACME");
    expect(seen.projects).toMatchObject([{ name: "Netz", open: 2, overdue: 1, done: 1 }]);
    expect(seen.tasks.map((entry) => entry.title)).toEqual(["Router", "Kabel"]);
    expect(seen).toMatchObject({ open: 2, overdue: 1, minutes: { month: 45, lastMonth: 0 } });

    expect(await page("lena", ids.acme)).toMatchObject({
      projects: [],
      tasks: [],
      open: 0,
      overdue: 0,
      minutes: { month: 0, lastMonth: 0 },
    });
  });

  it("counts a task of a hidden project under the project it is seen in (A17)", async () => {
    const shared = await task("sara", ids.umzug, "Beide");
    await as("sara").post(`/api/tasks/${shared}/projects`, { projectId: ids.netz }).expect(201);
    expect(await customers("max")).toEqual([
      ["ACME", 1, 0],
      ["Berger", 0, 0],
    ]);
    const seen = await page("max", ids.acme);
    expect(seen.tasks).toMatchObject([{ title: "Beide", projectName: "Netz" }]);
    expect(JSON.stringify(seen)).not.toContain("Umzug");
    expect((await page("max", ids.berger)).tasks).toEqual([]);
    expect((await page("sara", ids.berger)).tasks).toMatchObject([{ title: "Beide" }]);
  });

  it("leaves out archived projects and the trash", async () => {
    const gone = await task("anna", ids.netz, "Weg");
    await as("anna").post(`/api/tasks/${gone}/trash`);
    await t.prisma.task.update({ where: { id: gone }, data: { deletedAt: new Date() } });
    expect((await page("anna", ids.acme)).open).toBe(0);
    await task("anna", ids.netz, "Da");
    expect((await page("anna", ids.acme)).open).toBe(1);
    await t.prisma.project.update({ where: { id: ids.netz }, data: { archivedAt: new Date() } });
    expect(await page("anna", ids.acme)).toMatchObject({ open: 0, projects: [], tasks: [] });
  });

  it("needs a sign-in and a customer that exists", async () => {
    await get(t.app, "/api/reports/customers").expect(401);
    await get(t.app, `/api/reports/customers/${ids.acme}`).expect(401);
    await as("anna").get(`/api/reports/customers/${ids.netz}`).expect(404);
    await as("anna").get("/api/reports/customers/acme").expect(400);
  });
});

describe("workload (C18)", () => {
  it("adds up tasks and the work left per person and week", async () => {
    const nextWeek = workloadWeeks(today())[1] ?? "";
    const both = [ids.anna, ids.max];
    const estimated = await task("anna", ids.netz, "Beide", {
      due: { date: nextWeek },
      estimateMinutes: 120,
      assigneeIds: both,
    });
    await as("max")
      .post(`/api/tasks/${estimated}/time`, { minutes: 30, day: today(), note: "" })
      .expect(201);
    await task("anna", ids.netz, "Ohne Schätzung", {
      due: { date: nextWeek },
      assigneeIds: [ids.max],
    });
    await task("anna", ids.netz, "Zu spät", {
      due: { date: addDays(today(), -1) },
      estimateMinutes: 60,
      assigneeIds: [ids.max],
    });
    await task("anna", ids.netz, "Niemand");
    await task("anna", ids.netz, "Fern", {
      due: { date: addDays(thisWeek(), 42) },
      assigneeIds: [ids.anna],
    });

    const table = await workload("max");
    expect(table.weeks).toHaveLength(6);
    expect(table.rows.map((row) => row.user?.name ?? null)).toEqual([
      "Anna Kern",
      "Lena Berg",
      "Max Steiner",
      "Sara Vogel",
      null,
    ]);
    // A task of two people counts for each in full.
    expect(rowOf(table, "Anna Kern")?.cells).toEqual({
      [nextWeek]: { tasks: 1, minutes: 90, withoutEstimate: 0 },
      later: { tasks: 1, minutes: 0, withoutEstimate: 1 },
    });
    expect(rowOf(table, "Max Steiner")).toMatchObject({
      cells: {
        overdue: { tasks: 1, minutes: 60, withoutEstimate: 0 },
        [nextWeek]: { tasks: 2, minutes: 90, withoutEstimate: 1 },
      },
      total: { tasks: 3, minutes: 150, withoutEstimate: 1 },
    });
    expect(rowOf(table, null)?.cells).toEqual({
      none: { tasks: 1, minutes: 0, withoutEstimate: 1 },
    });

    expect(await cell("max", ids.max, nextWeek)).toEqual(["Beide", "Ohne Schätzung"]);
    expect(await cell("max", ids.max, "overdue")).toEqual(["Zu spät"]);
    expect(await cell("max", "none", "none")).toEqual(["Niemand"]);
  });

  it("shows nobody the work of projects they do not read", async () => {
    await task("sara", ids.umzug, "Geheim", { assigneeIds: [ids.sara] });
    expect(rowOf(await workload("sara"), "Sara Vogel")?.total.tasks).toBe(1);
    expect(rowOf(await workload("max"), "Sara Vogel")?.total.tasks).toBe(0);
    expect(await cell("sara", ids.sara, "none")).toEqual(["Geheim"]);
    expect(await cell("max", ids.sara, "none")).toEqual([]);
  });

  it("checks the sign-in and the cell asked for", async () => {
    await get(t.app, "/api/reports/workload").expect(401);
    await get(t.app, "/api/reports/workload/tasks").expect(401);
    for (const query of ["", "?userId=none", "?userId=none&cell=2026-02-30", "?userId=x&cell=none"])
      await as("anna").get(`/api/reports/workload/tasks${query}`).expect(400);
  });
});

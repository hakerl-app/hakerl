import { addDays, dateInZone, type TimeReport } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The time report (A19, plan "Phase 20"). Cast: Anna owns the private project
// "Netz" of the customer ACME and shares it with Max. Sara owns "Umzug" (customer Berger),
// which nobody else reads; one of its tasks also stands in "Netz" (A17).

type Who = "anna" | "max" | "sara" | "lena";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who | "acme" | "berger" | "netz" | "umzug", string>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
});
const today = () => dateInZone(new Date(), "Europe/Vienna");
const from = () => addDays(today(), -90);

const report = async (who: Who, query: Record<string, string> = {}) =>
  (
    await as(who)
      .get("/api/reports/time")
      .query({ from: from(), to: today(), groupBy: "project", ...query })
      .expect(200)
  ).body as TimeReport;
const lines = (found: TimeReport) => found.rows.map((row) => [row.name, row.minutes]);

async function project(who: Who, name: string, customerId: string): Promise<string> {
  const body = { name, visibility: "PRIVATE", customerId };
  return (await as(who).post("/api/projects", body).expect(201)).body.id as string;
}
async function task(who: Who, projectId: string, title: string): Promise<string> {
  return (await as(who).post(`/api/projects/${projectId}/tasks`, { title }).expect(201)).body
    .id as string;
}
const log = (who: Who, taskId: string, minutes: number, day = today(), note = "") =>
  as(who).post(`/api/tasks/${taskId}/time`, { minutes, day, note }).expect(201);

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

describe("time report (A19)", () => {
  it("adds up by project, customer, person and month", async () => {
    const switches = await task("anna", ids.netz, "Switches tauschen");
    await log("anna", switches, 90);
    await log("max", switches, 30);
    await log("max", switches, 15, addDays(today(), -80));

    const byProject = await report("anna");
    expect(byProject).toMatchObject({ minutes: 135, entries: 3 });
    expect(lines(byProject)).toEqual([["Netz", 135]]);
    expect(lines(await report("anna", { groupBy: "customer" }))).toEqual([["ACME", 135]]);
    expect(lines(await report("anna", { groupBy: "person" }))).toEqual([
      ["Anna Kern", 90],
      ["Max Steiner", 45],
    ]);
    const months = await report("anna", { groupBy: "month" });
    expect(months.rows.map((row) => [row.id, row.minutes])).toEqual([
      [addDays(today(), -80).slice(0, 7), 15],
      [today().slice(0, 7), 120],
    ]);
    // The period counts whole days, both ends included.
    expect((await report("anna", { from: today() })).minutes).toBe(120);
  });

  it("counts only what the person reads, for an admin as well", async () => {
    await log("anna", await task("anna", ids.netz, "Switches"), 60);
    await log("sara", await task("sara", ids.umzug, "Kisten"), 45);
    await t.prisma.user.update({ where: { id: ids.lena }, data: { role: "ADMIN" } });

    expect(lines(await report("max"))).toEqual([["Netz", 60]]);
    expect(lines(await report("sara"))).toEqual([
      ["Netz", 60],
      ["Umzug", 45],
    ]);
    expect(await report("lena")).toMatchObject({
      minutes: 0,
      rows: [],
      choices: { customers: [], projects: [], people: [] },
    });
    // Asking for the project by its id tells nothing either.
    expect((await report("max", { projectId: ids.umzug })).rows).toEqual([]);
    await get(t.app, "/api/reports/time?from=2026-01-01&to=2026-01-31&groupBy=month").expect(401);
  });

  it("puts a task of a hidden project under the project it is seen in (A17)", async () => {
    const moved = await task("sara", ids.umzug, "Router mitnehmen");
    await as("sara").post(`/api/tasks/${moved}/projects`, { projectId: ids.netz }).expect(201);
    await log("sara", moved, 20);

    const seen = await report("max", { groupBy: "customer" });
    expect(lines(seen)).toEqual([["ACME", 20]]);
    expect(JSON.stringify(seen)).not.toContain("Umzug");
    expect(JSON.stringify(seen)).not.toContain("Berger");
    expect((await report("max", { customerId: ids.berger })).rows).toEqual([]);
    expect(lines(await report("sara", { groupBy: "customer" }))).toEqual([["Berger", 20]]);
  });

  it("filters, and keeps the choices of the filters", async () => {
    const own = await task("anna", ids.netz, "Switches");
    await log("anna", own, 60);
    await log("max", own, 30);
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body as { id: string };
    await log("anna", await task("anna", inbox.id, "Ablage"), 10);

    expect(await report("anna", { userId: ids.max })).toMatchObject({ minutes: 30, entries: 1 });
    expect(await report("anna", { customerId: "none" })).toMatchObject({ minutes: 10 });
    const filtered = await report("anna", { customerId: ids.acme });
    expect(filtered.minutes).toBe(90);
    expect(filtered.choices.projects).toHaveLength(2);
    expect(filtered.choices.people.map((person) => person.name)).toEqual([
      "Anna Kern",
      "Max Steiner",
    ]);
    const customers = await report("anna", { groupBy: "customer" });
    expect(customers.rows).toContainEqual({ id: null, name: null, minutes: 10, entries: 1 });
  });

  it("leaves out the trash and keeps the archive and deleted accounts", async () => {
    const own = await task("anna", ids.netz, "Switches");
    const gone = await task("anna", ids.netz, "Irrtum");
    await log("max", own, 60);
    await log("anna", gone, 30);
    await t.prisma.task.update({ where: { id: gone }, data: { deletedAt: new Date() } });
    await t.prisma.task.update({
      where: { id: own },
      data: { done: true, doneAt: new Date(), archivedAt: new Date() },
    });
    await t.prisma.timeEntry.updateMany({ where: { taskId: own }, data: { userId: null } });

    const people = await report("anna", { groupBy: "person" });
    expect(people.rows).toEqual([{ id: null, name: null, minutes: 60, entries: 1 }]);
    await t.prisma.project.update({ where: { id: ids.netz }, data: { deletedAt: new Date() } });
    expect((await report("anna")).minutes).toBe(0);
  });

  it("refuses a period that is too long, turned around or no date", async () => {
    for (const query of [
      { from: "2026-02-01", to: "2026-01-01" },
      { from: "2025-01-01", to: "2026-01-02" },
      { from: "2026-02-30", to: "2026-03-01" },
      { from: "2026-01-01", to: "2026-01-31", groupBy: "task" },
      { from: "2026-01-01", to: "2026-01-31", customerId: "ACME" },
    ]) {
      await as("anna")
        .get("/api/reports/time")
        .query({ groupBy: "project", ...query })
        .expect(400);
    }
    await as("anna")
      .get("/api/reports/time")
      .query({ from: "2025-01-01", to: "2026-01-01", groupBy: "project" })
      .expect(200);
  });
});

describe("export of the time (A19)", () => {
  it("writes one line per entry, follows the filters and is kept in the audit log", async () => {
    const own = await task("anna", ids.netz, "Switches; Keller");
    await log("anna", own, 90, today(), "=1+1");
    await log("max", own, 20, addDays(today(), -1));
    await log("sara", await task("sara", ids.umzug, "Kisten"), 45);

    const file = await as("anna")
      .get("/api/reports/time/export")
      .query({ from: from(), to: today() })
      .expect(200);
    expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(file.headers["cache-control"]).toBe("no-store");
    expect(file.headers["content-disposition"]).toBe(
      `attachment; filename="hakerl-zeit-${from()}-bis-${today()}-${today()}.csv"`,
    );
    expect(file.text.replace("\uFEFF", "").split("\r\n")).toEqual([
      "Tag;Person;Kunde;Projekt;Aufgabe;Minuten;Stunden;Notiz",
      `${addDays(today(), -1)};Max Steiner;ACME;Netz;"Switches; Keller";20;0,33;`,
      `${today()};Anna Kern;ACME;Netz;"Switches; Keller";90;1,50;'=1+1`,
      "",
    ]);
    const mine = await as("anna")
      .get("/api/reports/time/export")
      .query({ from: from(), to: today(), userId: ids.max })
      .expect(200);
    expect(mine.text).toContain("Max Steiner");
    expect(mine.text).not.toContain("Anna Kern");

    const event = await t.prisma.auditEvent.findFirst({ where: { kind: "EXPORT_DOWNLOADED" } });
    expect(event).toMatchObject({ actorId: ids.anna, details: { format: "csv", scope: "time" } });
    // Nobody gets a line of what they cannot read.
    const max = await as("max")
      .get("/api/reports/time/export")
      .query({ from: from(), to: today() })
      .expect(200);
    expect(max.text).not.toContain("Umzug");
    await get(t.app, "/api/reports/time/export?from=2026-01-01&to=2026-01-31").expect(401);
  });
});

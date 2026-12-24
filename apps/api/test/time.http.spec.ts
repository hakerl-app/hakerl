import {
  addDays,
  dateInZone,
  type ExportFile,
  type ProjectTemplateInfo,
  TIME_ENTRIES_MAX,
  type TaskDetails,
  type TaskHistoryPage,
  type TimeEntryInfo,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Time of a task (A16, spec 4.19, plan step 4): an estimate on the
// task, and entries of time spent per person and day. Cast: Anna owns the project, Max may
// edit it, Lena may read it, Sara has no access.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const today = () => dateInZone(new Date(), "Europe/Vienna");
const log = (who: Who, body: object, id = taskId) => as(who).post(`/api/tasks/${id}/time`, body);
const entries = async (who: Who, id = taskId) =>
  (await as(who).get(`/api/tasks/${id}/time`).expect(200)).body as TimeEntryInfo[];
const details = async (who: Who, id = taskId) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  ids.anna = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  ids.max = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  ids.lena = (await t.createUser({ email: "lena@example.com", name: "Lena Berg" })).id;
  ids.sara = (await t.createUser({ email: "sara@example.com", name: "Sara Vogel" })).id;
  await t.prisma.user.updateMany({ data: { timezone: "Europe/Vienna" } });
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
  taskId = (
    await as("anna")
      .post(`/api/projects/${projectId}/tasks`, { title: "Router tauschen" })
      .expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await t.close();
});

describe("the estimate (A16)", () => {
  it("is set and taken away by who may edit, with the history", async () => {
    await as("max").patch(`/api/tasks/${taskId}`, { estimateMinutes: 90 }).expect(200);
    expect(await details("lena")).toMatchObject({ estimateMinutes: 90, loggedMinutes: 0 });
    await as("lena").patch(`/api/tasks/${taskId}`, { estimateMinutes: 30 }).expect(403);
    for (const wrong of [0, 59_941, 1.5, "90"]) {
      await as("max").patch(`/api/tasks/${taskId}`, { estimateMinutes: wrong }).expect(400);
    }
    // Another person takes it away: one entry each (one person's changes within five minutes
    // are one entry).
    await as("anna").patch(`/api/tasks/${taskId}`, { estimateMinutes: null }).expect(200);
    expect((await details("anna")).estimateMinutes).toBeNull();
    const page = (await as("anna").get(`/api/tasks/${taskId}/history`).expect(200))
      .body as TaskHistoryPage;
    expect(
      page.entries
        .filter((entry) => entry.field === "estimate")
        .map((entry) => [entry.before, entry.after]),
    ).toEqual([
      [90, null],
      [null, 90],
    ]);
  });

  it("goes with the next task of a series, a copy and a project template; time spent does not", async () => {
    await as("anna")
      .patch(`/api/tasks/${taskId}`, {
        estimateMinutes: 45,
        due: { date: "2026-12-10" },
        recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [4] },
      })
      .expect(200);
    await log("anna", { minutes: 30, day: today() }).expect(201);
    const done = (await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200))
      .body as TaskDetails;
    expect(await details("anna", done.nextTask?.id ?? "")).toMatchObject({
      estimateMinutes: 45,
      loggedMinutes: 0,
    });

    const copy = (
      await as("anna")
        .post(`/api/projects/${projectId}/copy`, { name: "Kopie", dueDates: false })
        .expect(201)
    ).body as { id: string };
    const copied = await t.prisma.task.findMany({
      where: { projectId: copy.id },
      select: { estimateMinutes: true, loggedMinutes: true },
    });
    expect(copied).toContainEqual({ estimateMinutes: 45, loggedMinutes: 0 });
    expect(await t.prisma.timeEntry.count()).toBe(1);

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
    const fromTemplate = await t.prisma.task.findMany({
      where: { projectId: made.id },
      select: { estimateMinutes: true },
    });
    expect(fromTemplate).toContainEqual({ estimateMinutes: 45 });
  });
});

describe("time spent (A16)", () => {
  it("needs a sign-in, and a stranger finds no task", async () => {
    await get(t.app, `/api/tasks/${taskId}/time`).expect(401);
    await post(t.app, `/api/tasks/${taskId}/time`).send({ minutes: 5, day: today() }).expect(401);
    await as("sara").get(`/api/tasks/${taskId}/time`).expect(404);
    await log("sara", { minutes: 5, day: today() }).expect(404);
    const mine = (await log("anna", { minutes: 5, day: today() }).expect(201))
      .body as TimeEntryInfo;
    await del(t.app, `/api/time-entries/${mine.id}`).expect(401);
    await as("sara").del(`/api/time-entries/${mine.id}`).expect(404);
    expect(await entries("anna")).toHaveLength(1);
  });

  it("is read by readers, added by editors, and adds up on the task", async () => {
    await log("lena", { minutes: 30, day: today() }).expect(403);
    const first = (
      await log("max", { minutes: 30, day: addDays(today(), -1), note: "Termin" }).expect(201)
    ).body as TimeEntryInfo;
    expect(first).toMatchObject({
      minutes: 30,
      day: addDays(today(), -1),
      note: "Termin",
      user: { id: ids.max, name: "Max Steiner" },
      mine: true,
    });
    await log("anna", { minutes: 45, day: today() }).expect(201);
    const seen = await entries("lena");
    expect(seen.map((entry) => [entry.user?.name, entry.minutes, entry.mine])).toEqual([
      ["Anna Kern", 45, false],
      ["Max Steiner", 30, false],
    ]);
    expect((await details("lena")).loggedMinutes).toBe(75);
    // The board carries the sum as well.
    const board = (await as("lena").get(`/api/projects/${projectId}/board`).expect(200)).body as {
      tasks: { id: string; loggedMinutes: number }[];
    };
    expect(board.tasks.find((task) => task.id === taskId)?.loggedMinutes).toBe(75);
  });

  it("deletes only own entries, and the sum follows", async () => {
    const annas = (await log("anna", { minutes: 45, day: today() }).expect(201))
      .body as TimeEntryInfo;
    const maxs = (await log("max", { minutes: 30, day: today() }).expect(201))
      .body as TimeEntryInfo;
    const refused = await as("max").del(`/api/time-entries/${annas.id}`).expect(403);
    expect(refused.body).toMatchObject({ code: "FORBIDDEN" });
    await as("max").del(`/api/time-entries/${maxs.id}`).expect(204);
    await as("max").del(`/api/time-entries/${maxs.id}`).expect(404);
    expect((await details("anna")).loggedMinutes).toBe(45);
  });

  it("refuses what does not fit: minutes, note, days ahead and too far back", async () => {
    for (const body of [
      { minutes: 0, day: today() },
      { minutes: 1441, day: today() },
      { minutes: 10, day: today(), note: "x".repeat(201) },
      { minutes: 10, day: "2026-13-01" },
      { minutes: 10 },
      { minutes: 10, day: today(), userId: ids.max },
    ]) {
      await log("anna", body).expect(400);
    }
    const ahead = await log("anna", { minutes: 10, day: addDays(today(), 1) }).expect(400);
    expect(ahead.body).toMatchObject({ code: "TIME_ENTRY_DAY" });
    await log("anna", { minutes: 10, day: addDays(today(), -367) }).expect(400);
    await log("anna", { minutes: 10, day: addDays(today(), -366) }).expect(201);
    expect((await details("anna")).loggedMinutes).toBe(10);
  });

  it("counts the day on the clocks of the person", async () => {
    // Far ahead of UTC: there, today may already be tomorrow in UTC terms.
    const zone = "Pacific/Kiritimati";
    await t.prisma.user.update({ where: { id: ids.anna }, data: { timezone: zone } });
    const there = dateInZone(new Date(), zone);
    await log("anna", { minutes: 10, day: there }).expect(201);
    await log("anna", { minutes: 10, day: addDays(there, 1) }).expect(400);
  });

  it("takes at most 1000 entries per task", async () => {
    await t.prisma.timeEntry.createMany({
      data: Array.from({ length: TIME_ENTRIES_MAX }, () => ({
        taskId,
        userId: ids.anna,
        day: new Date(`${today()}T00:00:00.000Z`),
        minutes: 1,
      })),
    });
    const refused = await log("anna", { minutes: 1, day: today() }).expect(409);
    expect(refused.body).toMatchObject({ code: "TOO_MANY_TIME_ENTRIES" });
  });

  it("is in the export and in the data export, and stays without a name when the account goes", async () => {
    await as("anna").patch(`/api/tasks/${taskId}`, { estimateMinutes: 120 }).expect(200);
    await log("max", { minutes: 30, day: "2026-11-30", note: "Vorbereitung" }).expect(201);
    const file = JSON.parse(
      (await as("anna").get(`/api/projects/${projectId}/export?format=json`).expect(200)).text,
    ) as ExportFile;
    expect(file.projects[0]?.tasks[0]).toMatchObject({
      estimateMinutes: 120,
      timeEntries: [
        { person: "Max Steiner", day: "2026-11-30", minutes: 30, note: "Vorbereitung" },
      ],
    });
    const csv = (await as("anna").get(`/api/projects/${projectId}/export?format=csv`).expect(200))
      .text;
    expect(csv).toContain("Schätzung (Min.)");
    expect(csv).toContain("Erfasst (Min.)");

    const own = JSON.parse((await as("max").get("/api/me/data-export").expect(200)).text) as {
      time: { minutes: number; task: { id: string } }[];
    };
    expect(own.time).toEqual([
      expect.objectContaining({ minutes: 30, task: expect.objectContaining({ id: taskId }) }),
    ]);

    await t.prisma.user.delete({ where: { id: ids.max } });
    const left = await entries("anna");
    expect(left).toMatchObject([{ minutes: 30, user: null, mine: false }]);
    expect((await details("anna")).loggedMinutes).toBe(30);
  });
});

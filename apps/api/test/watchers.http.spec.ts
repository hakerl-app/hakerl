import { addDays, type NotificationInfo, type TaskDetails, WATCHERS_MAX } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { hashPassword } from "../src/auth/password.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Watching a task (D7, spec 4.19, plan step 2): whoever can read a
// task may watch it, and is then told of its comments and of it being done or opened again,
// once, with the switches of each kind, and only while they can see it.
// Cast: Anna owns the project, Max may edit it, Lena may read it, Sara has no access.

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
const watch = (who: Who, id = taskId) => as(who).put(`/api/tasks/${id}/watch`);
const unwatch = (who: Who, id = taskId) => as(who).del(`/api/tasks/${id}/watch`);
const details = async (who: Who, id = taskId) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;
/** What a person finds at the bell, as "TYPE title (who did it)". */
async function told(who: Who): Promise<string[]> {
  const list = (await as(who).get("/api/notifications").expect(200)).body as NotificationInfo[];
  return list.map((entry) => `${entry.type} ${entry.title} (${entry.actor?.name ?? "-"})`);
}
const share = (users: { userId: string; role: "READ" | "EDIT" }[]) =>
  as("anna").put(`/api/projects/${projectId}/shares`, { users }).expect(200);
const SHARES = () => [
  { userId: ids.max, role: "EDIT" as const },
  { userId: ids.lena, role: "READ" as const },
];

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
  await share(SHARES());
  taskId = (
    await as("anna")
      .post(`/api/projects/${projectId}/tasks`, { title: "Router tauschen" })
      .expect(201)
  ).body.id as string;
  await t.prisma.notification.deleteMany();
});

afterAll(async () => {
  await t.close();
});

describe("watching a task (D7)", () => {
  it("needs a sign-in, and a stranger finds no task", async () => {
    await put(t.app, `/api/tasks/${taskId}/watch`).expect(401);
    await del(t.app, `/api/tasks/${taskId}/watch`).expect(401);
    await watch("sara").expect(404);
    await unwatch("sara").expect(404);
    expect(await t.prisma.taskWatcher.count()).toBe(0);
  });

  it("is for whoever can read the task, both ways idempotent", async () => {
    expect((await watch("lena").expect(200)).body).toEqual({ watching: true, watchers: 1 });
    expect((await watch("lena").expect(200)).body).toEqual({ watching: true, watchers: 1 });
    expect((await watch("max").expect(200)).body).toEqual({ watching: true, watchers: 2 });
    expect(await details("lena")).toMatchObject({
      watching: true,
      watchers: [
        { id: ids.lena, name: "Lena Berg" },
        { id: ids.max, name: "Max Steiner" },
      ],
    });
    expect((await details("anna")).watching).toBe(false);
    expect((await unwatch("lena").expect(200)).body).toEqual({ watching: false, watchers: 1 });
    expect((await unwatch("lena").expect(200)).body).toEqual({ watching: false, watchers: 1 });
    expect((await details("lena")).watching).toBe(false);
  });

  it("tells who watches of a comment, once, and not the one who wrote it", async () => {
    await watch("lena").expect(200);
    await watch("max").expect(200);
    // Max is responsible as well: one notification all the same.
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { assigneeIds: [ids.max] })
      .expect(200);
    await t.prisma.notification.deleteMany();
    await as("anna")
      .post(`/api/tasks/${taskId}/comments`, { body: "Bitte bis Freitag." })
      .expect(201);
    expect(await told("lena")).toEqual(["COMMENT Router tauschen (Anna Kern)"]);
    expect(await told("max")).toEqual(["COMMENT Router tauschen (Anna Kern)"]);
    expect(await told("anna")).toEqual([]);
    // Max writes himself: he is not told of his own comment.
    await t.prisma.notification.deleteMany();
    await as("max").post(`/api/tasks/${taskId}/comments`, { body: "Erledige ich." }).expect(201);
    expect(await told("lena")).toEqual(["COMMENT Router tauschen (Max Steiner)"]);
    expect(await told("max")).toEqual([]);
  });

  it("tells who watches when the task is done and opened again", async () => {
    await watch("lena").expect(200);
    await as("max").patch(`/api/tasks/${taskId}`, { done: true }).expect(200);
    await as("max").patch(`/api/tasks/${taskId}`, { done: false }).expect(200);
    expect(await told("lena")).toEqual([
      "TASK_REOPENED Router tauschen (Max Steiner)",
      "TASK_DONE Router tauschen (Max Steiner)",
    ]);
    // Opened again with „Rückgängig“ after checking off, back to its place.
    await t.prisma.notification.deleteMany();
    const { columnId, position } = await details("max");
    await as("max").patch(`/api/tasks/${taskId}`, { done: true }).expect(200);
    await as("max").post(`/api/tasks/${taskId}/undo-done`, { columnId, position }).expect(200);
    expect(await told("lena")).toEqual([
      "TASK_REOPENED Router tauschen (Max Steiner)",
      "TASK_DONE Router tauschen (Max Steiner)",
    ]);
  });

  it("keeps to the switch of each kind", async () => {
    await watch("lena").expect(200);
    await as("lena")
      .put("/api/notifications/settings", { types: { COMMENT: { inApp: false, email: false } } })
      .expect(200);
    await as("anna").post(`/api/tasks/${taskId}/comments`, { body: "Neu." }).expect(201);
    expect(await told("lena")).toEqual([]);
  });

  it("tells nobody who lost access, and again once it is back", async () => {
    await watch("lena").expect(200);
    await share([{ userId: ids.max, role: "EDIT" }]);
    await t.prisma.notification.deleteMany();
    await as("anna").post(`/api/tasks/${taskId}/comments`, { body: "Ohne Lena." }).expect(201);
    expect(await told("lena")).toEqual([]);
    await watch("lena").expect(404);
    await share(SHARES());
    await t.prisma.notification.deleteMany();
    await as("anna").post(`/api/tasks/${taskId}/comments`, { body: "Mit Lena." }).expect(201);
    expect(await told("lena")).toEqual(["COMMENT Router tauschen (Anna Kern)"]);
  });

  it("takes at most 50 people per task", async () => {
    const password = await hashPassword("ein-langes-passwort");
    await t.prisma.user.createMany({
      data: Array.from({ length: WATCHERS_MAX }, (_, index) => ({
        email: `leser${String(index)}@example.com`,
        name: `Leser ${String(index)}`,
        initials: "LE",
        passwordHash: password,
      })),
    });
    const readers = await t.prisma.user.findMany({
      where: { email: { startsWith: "leser" } },
      select: { id: true },
    });
    await t.prisma.taskWatcher.createMany({
      data: readers.map((reader) => ({ taskId, userId: reader.id })),
    });
    const refused = await watch("lena").expect(409);
    expect(refused.body).toMatchObject({ code: "TOO_MANY_WATCHERS" });
    // Who watches already may say so again.
    await t.prisma.taskWatcher.deleteMany({ where: { userId: readers[0]?.id ?? "" } });
    await watch("lena").expect(200);
    await watch("lena").expect(200);
  });

  it("goes with the next task of a series, and the account takes its watches along", async () => {
    const due = "2026-12-10";
    await as("anna")
      .patch(`/api/tasks/${taskId}`, {
        due: { date: due },
        recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [4] },
      })
      .expect(200);
    await watch("lena").expect(200);
    const done = (await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200))
      .body as TaskDetails;
    const next = done.nextTask;
    expect(next?.dueDate).toBe(addDays(due, 7));
    expect((await details("lena", next?.id ?? "")).watching).toBe(true);

    // The data export (I6) names the watches; deleting the account removes them.
    const exported = JSON.parse((await as("lena").get("/api/me/data-export").expect(200)).text) as {
      watching: { task: { id: string } }[];
    };
    expect(exported.watching.map((entry) => entry.task.id).sort()).toEqual(
      [taskId, next?.id ?? ""].sort(),
    );
    await t.prisma.user.delete({ where: { id: ids.lena } });
    expect(await t.prisma.taskWatcher.count()).toBe(0);
  });
});

import type { BoardInfo, ColumnInfo, ProjectInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ProjectsService } from "../src/projects/projects.service.js";
import { TrashService } from "../src/trash/trash.service.js";
import { createTestApp, del, get, oneColumn, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// What happens when several requests change one board at the same moment, and what the
// archive of a project does to its trash (findings of the review of phase 5).
// Cast: Anna owns the project, Tom edits it.

let t: TestApp;
type Who = "anna" | "tom";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let otherProjectId: string;
const columns = {} as Record<"open" | "work", string>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "tom"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, role: "MEMBER" })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  for (const name of ["Kunden-Onboarding", "Anderes Projekt"]) {
    const project = await as("anna")
      .post("/api/projects", { name, visibility: "PRIVATE" })
      .expect(201);
    await put(t.app, `/api/projects/${project.body.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.tom, role: "EDIT" }] })
      .expect(200);
    await oneColumn(t, project.body.id as string);
    if (name === "Kunden-Onboarding") projectId = project.body.id;
    else otherProjectId = project.body.id;
  }
  columns.open = (await board(projectId)).columns[0]?.id ?? "";
  const all = (
    await as("anna").post(`/api/projects/${projectId}/columns`, { name: "In Arbeit" }).expect(201)
  ).body as ColumnInfo[];
  columns.work = all.find((column) => column.name === "In Arbeit")?.id ?? "";
});

afterAll(async () => {
  await t.close();
});

async function board(id: string): Promise<BoardInfo> {
  return (await as("anna").get(`/api/projects/${id}/board`).expect(200)).body as BoardInfo;
}
async function task(title: string, column: "open" | "work" = "open"): Promise<string> {
  const created = await as("anna")
    .post(`/api/projects/${projectId}/tasks`, { title, columnId: columns[column] })
    .expect(201);
  return created.body.id as string;
}
/** Every task of the two projects lies in a column of its own project. */
async function strays() {
  const tasks = await t.prisma.task.findMany({
    select: { title: true, projectId: true, column: { select: { projectId: true } } },
  });
  return tasks.filter((entry) => entry.column.projectId !== entry.projectId).map((e) => e.title);
}
/**
 * Holds the row of a project the way a change of its board does, until `release` is called.
 * Requests that change the board wait meanwhile, which makes a race repeatable.
 */
async function holdProject(id: string) {
  const resolvers: (() => void)[] = [];
  const until = new Promise<void>((resolve) => {
    resolvers.push(resolve);
  });
  const isLocked = new Promise<void>((resolve) => {
    resolvers.push(resolve);
  });
  const done = t.prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM projects WHERE id = ${id}::uuid FOR UPDATE`;
      resolvers[1]?.();
      await until;
    },
    { timeout: 20_000 },
  );
  await isLocked;
  return { release: () => resolvers[0]?.(), done };
}

describe("a card is placed while the task or the column changes (C1, SPEC 4.4)", () => {
  it("never leaves a task in a column of another project", async () => {
    const x = await task("Wandert");
    const hold = await holdProject(projectId);
    // Tom drags the card into "In Arbeit"; the request waits for the board.
    const placed = as("tom")
      .patch(`/api/tasks/${x}`, { columnId: columns.work, position: 0 })
      .then((answer) => answer.status);
    await pause(300);
    // Anna moves the task to another project in the same moment.
    const moved = as("anna")
      .patch(`/api/tasks/${x}`, { projectId: otherProjectId })
      .then((answer) => answer.status);
    await pause(300);
    hold.release();
    await hold.done;
    const statuses = [await placed, await moved];

    // Whoever came second works on the task as it is by then, or is refused.
    expect(statuses.every((status) => status === 200 || status === 409)).toBe(true);
    expect(statuses).toContain(200);
    expect(await strays()).toEqual([]);
    const all = [...(await board(projectId)).tasks, ...(await board(otherProjectId)).tasks];
    expect(all.map((entry) => entry.title)).toEqual(["Wandert"]);
  });

  it("refuses a column that was deleted in the same moment, without an error of the server", async () => {
    const x = await task("Bleibt");
    const hold = await holdProject(projectId);
    const placed = as("tom")
      .patch(`/api/tasks/${x}`, { columnId: columns.work, position: 0 })
      .then((answer) => ({ status: answer.status, code: answer.body.code as string }));
    await pause(300);
    // The empty column goes while the request waits.
    await t.prisma.column.delete({ where: { id: columns.work } });
    hold.release();
    await hold.done;
    expect(await placed).toEqual({ status: 400, code: "INVALID_INPUT" });
    expect((await board(projectId)).tasks.map((entry) => entry.columnId)).toEqual([columns.open]);
  });

  it("follows the task into the column it was put in meanwhile", async () => {
    const [a, b] = [await task("A"), await task("B")];
    const hold = await holdProject(projectId);
    // Tom asks for the top place "in its column", knowing the task in "Offen".
    const placed = as("tom")
      .patch(`/api/tasks/${b}`, { position: 0 })
      .then((answer) => answer.status);
    await pause(300);
    // Meanwhile the column is emptied into "In Arbeit" (as deleting it would do).
    await t.prisma.task.updateMany({
      where: { id: { in: [a, b] } },
      data: { columnId: columns.work },
    });
    hold.release();
    await hold.done;
    expect(await placed).toBe(200);
    const all = [...(await board(projectId)).tasks].sort((x, y) => x.position - y.position);
    expect(all.map((entry) => [entry.title, entry.columnId])).toEqual([
      ["B", columns.work],
      ["A", columns.work],
    ]);
  });

  it("gives tasks that arrive in a project at the same moment places of their own", async () => {
    const moving = [];
    for (const title of ["A", "B", "C", "D", "E"]) moving.push(await task(title));
    const answers = await Promise.all(
      moving.map((id) => as("anna").patch(`/api/tasks/${id}`, { projectId: otherProjectId })),
    );
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200]);
    const arrived = (await board(otherProjectId)).tasks;
    expect(arrived).toHaveLength(5);
    expect(new Set(arrived.map((entry) => entry.position)).size).toBe(5);
    expect(await strays()).toEqual([]);
  });

  it("is backed by the database: a column of another project is refused there too", async () => {
    const x = await task("Fest");
    const foreign = (await board(otherProjectId)).columns[0]?.id ?? "";
    await expect(
      t.prisma.task.update({ where: { id: x }, data: { columnId: foreign } }),
    ).rejects.toThrow();
    expect(await strays()).toEqual([]);
  });
});

describe("changes to a board do not block what only refers to the project (SPEC 4.4)", () => {
  // Adding a task (also the next one of a repetition) only refers to its project. Such a
  // reference must not wait for a card move, or the two can wait for each other for ever.
  it("moves a card and changes a column while the project is referred to", async () => {
    const [, b] = [await task("A"), await task("B")];
    await t.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM projects WHERE id = ${projectId}::uuid FOR KEY SHARE`;
        const moved = await as("anna").patch(`/api/tasks/${b}`, { position: 0 });
        expect(moved.status).toBe(200);
        const renamed = await as("anna").patch(`/api/columns/${columns.work}`, { name: "Läuft" });
        expect(renamed.status).toBe(200);
      },
      { timeout: 4000 },
    );
    const all = [...(await board(projectId)).tasks].sort((x, y) => x.position - y.position);
    expect(all.map((entry) => entry.title)).toEqual(["B", "A"]);
  });

  it("checks repeating tasks off while cards of the same column are dragged", async () => {
    const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };
    const repeating = [];
    for (const title of ["R1", "R2", "R3", "R4"]) {
      const id = await task(title);
      await as("anna")
        .patch(`/api/tasks/${id}`, { due: { date: "2026-11-30", time: null }, recurrence: weekly })
        .expect(200);
      repeating.push(id);
    }
    const dragged = await task("S");
    const answers = await Promise.all([
      ...repeating.map((id) => as("anna").patch(`/api/tasks/${id}`, { done: true })),
      ...[0, 2, 1, 3].map((position) => as("tom").patch(`/api/tasks/${dragged}`, { position })),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 200));
    // Four done tasks, their four successors, and the dragged one.
    expect((await board(projectId)).tasks).toHaveLength(9);
  });
});

describe("deleting a column with very many tasks (C1)", () => {
  // Eight thousand rows: on a busy machine this takes longer than the usual limit of a test.
  // The test is about the result, not about speed.
  it("moves them in one go", async () => {
    await t.prisma.task.createMany({
      data: Array.from({ length: 8000 }, (_, index) => ({
        projectId,
        columnId: columns.work,
        title: `Aufgabe ${index}`,
        position: index,
        creatorId: ids.anna,
        // Most of a long-lived column lies in the archive.
        done: true,
        archivedAt: index < 7990 ? new Date("2026-01-01T00:00:00.000Z") : null,
      })),
    });
    const first = await task("Zuerst da");
    const answer = await as("anna").del(`/api/columns/${columns.work}?moveTo=${columns.open}`);
    expect(answer.status).toBe(200);
    expect((answer.body as ColumnInfo[]).map((column) => column.id)).toEqual([columns.open]);
    // Behind what was there, in their order, every task at a place of its own.
    const moved = await t.prisma.task.findMany({
      where: { projectId },
      orderBy: { position: "asc" },
      select: { id: true, title: true, position: true, columnId: true },
    });
    expect(moved).toHaveLength(8001);
    expect(moved.every((entry) => entry.columnId === columns.open)).toBe(true);
    expect(moved[0]?.id).toBe(first);
    expect(moved.slice(1, 4).map((entry) => entry.title)).toEqual([
      "Aufgabe 0",
      "Aufgabe 1",
      "Aufgabe 2",
    ]);
    expect(new Set(moved.map((entry) => entry.position)).size).toBe(8001);
  }, 120_000);
});

describe("the trash of an archived project (C5, A13)", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const day = (n: number) => new Date(Date.UTC(2027, 0, 1) + n * DAY);

  it("stands still: nothing runs out while nobody can look at it or bring it back", async () => {
    const projects = t.app.get(ProjectsService);
    const trash = t.app.get(TrashService);
    const id = await task("Vertrag prüfen");
    await as("tom").del(`/api/tasks/${id}`).expect(204);
    // Deleted on day 0, archived one day later: 29 days were left.
    await t.prisma.task.update({ where: { id }, data: { deletedAt: day(0) } });
    await projects.archive(ids.anna, projectId, day(1));

    // Forty days on, the job leaves the task alone.
    expect(await trash.purgeExpired(day(41))).toBe(0);
    expect(await t.prisma.task.count({ where: { id } })).toBe(1);

    // Restored on day 41: the clock goes on where it stopped.
    const restored = (await projects.restore(ids.anna, projectId, day(41))) as ProjectInfo;
    expect(restored.archivedAt).toBeNull();
    const listed = await trash.list(ids.anna, projectId, day(41));
    expect(listed.map((entry) => entry.title)).toEqual(["Vertrag prüfen"]);
    expect(listed[0]?.purgeAt).toBe(day(70).toISOString());
    expect(await trash.purgeExpired(day(69))).toBe(0);
    await trash.restore(ids.tom, id, day(69));
    expect((await board(projectId)).tasks.map((entry) => entry.title)).toEqual(["Vertrag prüfen"]);
  });

  it("runs out as ever in a project that was never archived, and after the return", async () => {
    const projects = t.app.get(ProjectsService);
    const trash = t.app.get(TrashService);
    const [kept, late] = [await task("Bleibt weg"), await task("Später gelöscht")];
    await as("tom").del(`/api/tasks/${kept}`).expect(204);
    await t.prisma.task.update({ where: { id: kept }, data: { deletedAt: day(0) } });
    await projects.archive(ids.anna, projectId, day(10));
    await projects.restore(ids.anna, projectId, day(20));
    // Deleted after the return: its 30 days count from then.
    await as("tom").del(`/api/tasks/${late}`).expect(204);
    await t.prisma.task.update({ where: { id: late }, data: { deletedAt: day(21) } });

    // Ten days of archive are added to the first one: gone after day 40, not before.
    expect(await trash.purgeExpired(day(39))).toBe(0);
    expect(await trash.purgeExpired(day(41))).toBe(1);
    expect(await t.prisma.task.count({ where: { id: kept } })).toBe(0);
    expect(await trash.purgeExpired(day(50))).toBe(0);
    expect(await trash.purgeExpired(day(52))).toBe(1);
  });
});

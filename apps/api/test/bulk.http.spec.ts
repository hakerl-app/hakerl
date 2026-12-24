import { BULK_MAX, type BulkResult, type BoardInfo, type TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Changing many tasks at once (G4): one change, all or nothing, and the way back. Cast: Anna
// owns a private project that Max reads and Tom edits; Tom owns a team project; Fremd owns a
// private project nobody else sees.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;
const OWNER: Record<keyof typeof projects, Who> = {
  private: "anna",
  team: "tom",
  foreign: "fremd",
};

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com` })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const create = async (who: Who, name: string, visibility: "PRIVATE" | "TEAM") =>
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies[who])
        .send({ name, visibility })
        .expect(201)
    ).body.id as string;
  projects.private = await create("anna", "Kunden-Onboarding", "PRIVATE");
  projects.team = await create("tom", "Intern", "TEAM");
  projects.foreign = await create("fremd", "Geheim", "PRIVATE");
  await put(t.app, `/api/projects/${projects.private}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

async function task(project: keyof typeof projects, title: string, extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projects[project]}/tasks`)
    .set("Cookie", cookies[OWNER[project]])
    .send({ title, ...extra })
    .expect(201);
  return response.body.id as string;
}

const bulk = (who: Who, body: object) =>
  post(t.app, "/api/tasks/bulk").set("Cookie", cookies[who]).send(body);
const read = async (id: string) =>
  (await get(t.app, `/api/tasks/${id}`).set("Cookie", cookies.tom).expect(200)).body as TaskDetails;
const board = async (project: keyof typeof projects) =>
  (
    await get(t.app, `/api/projects/${projects[project]}/board`)
      .set("Cookie", cookies.tom)
      .expect(200)
  ).body as BoardInfo;

describe("changing many tasks at once (G4)", () => {
  it("checks tasks of two projects off, into their done columns, and takes it back", async () => {
    const first = await task("private", "Router tauschen");
    const second = await task("team", "Server prüfen");
    const [privateBoard, teamBoard] = [await board("private"), await board("team")];
    const answer = await bulk("tom", {
      taskIds: [first, second],
      change: { kind: "done", done: true },
    }).expect(200);
    const result = answer.body as BulkResult;
    expect(result.before).toMatchObject([
      { id: first, done: false, columnId: privateBoard.columns[0]?.id, trashed: false },
      { id: second, done: false, columnId: teamBoard.columns[0]?.id },
    ]);
    expect(await read(first)).toMatchObject({ done: true, columnId: privateBoard.columns[2]?.id });
    expect(await read(second)).toMatchObject({ done: true, columnId: teamBoard.columns[2]?.id });

    // "Rückgängig": the states of before come back.
    await bulk("tom", { restore: result.before }).expect(200);
    expect(await read(first)).toMatchObject({ done: false, columnId: privateBoard.columns[0]?.id });
    expect(await read(second)).toMatchObject({ done: false, columnId: teamBoard.columns[0]?.id });
  });

  it("sets the due date and the priority, and leaves alone what is so already", async () => {
    const first = await task("private", "Router tauschen", { priority: "HIGH" });
    const second = await task("team", "Server prüfen");
    await bulk("tom", {
      taskIds: [first, second],
      change: { kind: "due", due: { date: "2030-01-10", time: "09:30" } },
    }).expect(200);
    await bulk("tom", {
      taskIds: [first, second],
      change: { kind: "priority", priority: "HIGH" },
    }).expect(200);
    for (const id of [first, second]) {
      expect(await read(id)).toMatchObject({ dueDate: "2030-01-10", priority: "HIGH" });
    }
    const cleared = (
      await bulk("tom", { taskIds: [first, second], change: { kind: "due", due: null } }).expect(
        200,
      )
    ).body as BulkResult;
    expect(cleared.before.map((state) => state.due)).toEqual([
      { date: "2030-01-10", time: "09:30" },
      { date: "2030-01-10", time: "09:30" },
    ]);
    expect(await read(first)).toMatchObject({ dueDate: null, dueAt: null });
    await bulk("tom", { restore: cleared.before }).expect(200);
    expect(await read(second)).toMatchObject({ dueDate: "2030-01-10" });
  });

  it("adds and takes away a responsible person and a label", async () => {
    const label = (
      await post(t.app, "/api/labels")
        .set("Cookie", cookies.anna)
        .send({ name: "Netzwerk", color: "blau" })
        .expect(201)
    ).body.id as string;
    const first = await task("private", "Router tauschen", { assigneeIds: [ids.anna] });
    const second = await task("private", "Switch prüfen");
    await bulk("anna", {
      taskIds: [first, second],
      change: { kind: "assignee", userId: ids.tom, add: true },
    }).expect(200);
    await bulk("anna", {
      taskIds: [first, second],
      change: { kind: "label", labelId: label, add: true },
    }).expect(200);
    expect((await read(first)).assignees.map((person) => person.id).sort()).toEqual(
      [ids.anna, ids.tom].sort(),
    );
    expect((await read(second)).labels.map((entry) => entry.id)).toEqual([label]);
    // Tom is told once per task that he is responsible now.
    expect(
      await t.prisma.notification.count({ where: { userId: ids.tom, type: "ASSIGNED" } }),
    ).toBe(2);
    await bulk("anna", {
      taskIds: [first, second],
      change: { kind: "assignee", userId: ids.anna, add: false },
    }).expect(200);
    expect((await read(first)).assignees.map((person) => person.id)).toEqual([ids.tom]);
  });

  it("moves tasks to another project and back", async () => {
    const first = await task("private", "Router tauschen");
    const second = await task("private", "Switch prüfen");
    const other = (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies.anna)
        .send({ name: "Zweites", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    const moved = (
      await bulk("anna", {
        taskIds: [first, second],
        change: { kind: "move", projectId: other },
      }).expect(200)
    ).body as BulkResult;
    const there = (
      await get(t.app, `/api/projects/${other}/board`).set("Cookie", cookies.anna).expect(200)
    ).body as BoardInfo;
    expect(there.tasks.map((entry) => entry.title)).toEqual(["Router tauschen", "Switch prüfen"]);
    await bulk("anna", { restore: moved.before }).expect(200);
    expect((await board("private")).tasks.map((entry) => entry.title).sort()).toEqual([
      "Router tauschen",
      "Switch prüfen",
    ]);
    // An editor who is no owner moves nothing into a project of somebody else: all stay.
    await bulk("tom", {
      taskIds: [first, second],
      change: { kind: "move", projectId: projects.team },
    }).expect(403);
    expect((await board("team")).tasks).toEqual([]);
  });

  it("puts moved tasks back into their columns and places when the move is taken back (review)", async () => {
    const [open, work] = (await board("private")).columns;
    await task("private", "Erste");
    const b = await task("private", "Zweite");
    await task("private", "Dritte", { columnId: work?.id });
    const d = await task("private", "Vierte", { columnId: work?.id });
    const other = (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies.anna)
        .send({ name: "Zweites", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    // "Erste" stays; "Zweite" from the first column and "Vierte" from the second go and come back.
    const moved = (
      await bulk("anna", { taskIds: [d, b], change: { kind: "move", projectId: other } }).expect(
        200,
      )
    ).body as BulkResult;
    await bulk("anna", { restore: moved.before }).expect(200);
    const back = await board("private");
    const titles = (columnId: string | undefined) =>
      back.tasks
        .filter((entry) => entry.columnId === columnId)
        .sort((x, y) => x.position - y.position)
        .map((entry) => entry.title);
    expect(titles(open?.id)).toEqual(["Erste", "Zweite"]);
    expect(titles(work?.id)).toEqual(["Dritte", "Vierte"]);
  });

  it("puts several tasks of one column back in their order, also with gaps and when done (second review)", async () => {
    const [open, work, done] = (await board("private")).columns;
    const other = (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies.anna)
        .send({ name: "Zweites", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    const inColumn = async (columnId: string | undefined) =>
      (await board("private")).tasks
        .filter((entry) => entry.columnId === columnId)
        .sort((x, y) => x.position - y.position)
        .map((entry) => entry.title);
    const t1 = await task("private", "Eins");
    const t2 = await task("private", "Zwei");
    const t3 = await task("private", "Drei");
    await task("private", "Vier");
    // A gap: "Zwei" goes to the second column; the first is not counted again.
    await patch(t.app, `/api/tasks/${t2}`)
      .set("Cookie", cookies.anna)
      .send({ columnId: work?.id, position: 0 })
      .expect(200);
    const moved = (
      await bulk("anna", { taskIds: [t3, t1], change: { kind: "move", projectId: other } }).expect(
        200,
      )
    ).body as BulkResult;
    await bulk("anna", { restore: moved.before }).expect(200);
    expect(await inColumn(open?.id)).toEqual(["Eins", "Drei", "Vier"]);

    // Done ones, one after the other, back into the done column in the order they had there.
    for (const id of [t1, t3]) {
      await patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).send({ done: true });
    }
    const doneBefore = await inColumn(done?.id);
    const away = (
      await bulk("anna", { taskIds: [t1, t3], change: { kind: "move", projectId: other } }).expect(
        200,
      )
    ).body as BulkResult;
    await bulk("anna", { restore: away.before }).expect(200);
    expect(await inColumn(done?.id)).toEqual(doneBefore);
  });

  it("moves tasks in the order of the request, and a done task back into an open column (second review)", async () => {
    const [, work] = (await board("private")).columns;
    const other = (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies.anna)
        .send({ name: "Zweites", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    const a = await task("private", "A");
    const b = await task("private", "B");
    const c = await task("private", "C");
    const moved = (
      await bulk("anna", { taskIds: [c, a, b], change: { kind: "move", projectId: other } }).expect(
        200,
      )
    ).body as BulkResult;
    const there = (
      await get(t.app, `/api/projects/${other}/board`).set("Cookie", cookies.anna).expect(200)
    ).body as BoardInfo;
    expect(
      [...there.tasks].sort((x, y) => x.position - y.position).map((entry) => entry.title),
    ).toEqual(["C", "A", "B"]);
    await bulk("anna", { restore: moved.before }).expect(200);

    // A done card may stand in any column (spec 4.4); it comes back there.
    await t.prisma.task.update({
      where: { id: a },
      data: { done: true, doneAt: new Date(), columnId: work?.id ?? "" },
    });
    const away = (
      await bulk("anna", { taskIds: [a], change: { kind: "move", projectId: other } }).expect(200)
    ).body as BulkResult;
    await bulk("anna", { restore: away.before }).expect(200);
    expect(await read(a)).toMatchObject({ done: true, columnId: work?.id });
  });

  it("waits instead of failing when two requests change the same tasks in opposite order (review)", async () => {
    const first = await task("private", "Router tauschen");
    const second = await task("team", "Server prüfen");
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        bulk("tom", {
          taskIds: index % 2 === 0 ? [first, second] : [second, first],
          change: { kind: "done", done: index % 4 < 2 },
        }),
      ),
    );
    for (const answer of answers) expect([200, 409]).toContain(answer.status);
  });

  it("puts tasks into the trash and brings them back", async () => {
    const first = await task("private", "Router tauschen");
    const second = await task("team", "Server prüfen");
    const trashed = (
      await bulk("tom", { taskIds: [first, second], change: { kind: "trash" } }).expect(200)
    ).body as BulkResult;
    await get(t.app, `/api/tasks/${first}`).set("Cookie", cookies.tom).expect(404);
    expect(trashed.before.map((state) => state.trashed)).toEqual([false, false]);
    await bulk("tom", { restore: trashed.before }).expect(200);
    expect(await read(first)).toMatchObject({ title: "Router tauschen" });
    expect(await read(second)).toMatchObject({ title: "Server prüfen" });
  });

  it("takes back the check-off of a repeating task with the next one it made", async () => {
    const id = await task("private", "Backup prüfen", { due: { date: "2030-01-06", time: null } });
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] } })
      .expect(200);
    const done = (
      await bulk("anna", { taskIds: [id], change: { kind: "done", done: true } }).expect(200)
    ).body as BulkResult;
    expect(await t.prisma.task.count({ where: { title: "Backup prüfen" } })).toBe(2);
    await bulk("anna", { restore: done.before }).expect(200);
    expect(await t.prisma.task.count({ where: { title: "Backup prüfen" } })).toBe(1);
    expect(await read(id)).toMatchObject({ done: false });
  });

  it("writes the way back of a check-off once, also when more comes back with it (phase 16)", async () => {
    const id = await task("private", "Router tauschen");
    const done = (
      await bulk("tom", { taskIds: [id], change: { kind: "done", done: true } }).expect(200)
    ).body as BulkResult;
    // Meanwhile somebody changes the priority: the way back sets it again as well.
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.anna)
      .send({ priority: "HIGH" })
      .expect(200);
    await bulk("tom", { restore: done.before }).expect(200);
    expect(await read(id)).toMatchObject({ done: false, priority: "NONE" });
    const events = await t.prisma.taskEvent.findMany({ where: { taskId: id, kind: "REOPENED" } });
    expect(events).toHaveLength(1);
  });
});

describe("all or nothing (G4)", () => {
  it("changes nothing when one task is unknown to the user: not found for all", async () => {
    const mine = await task("private", "Router tauschen");
    const hidden = await task("foreign", "Geheim");
    const answer = await bulk("tom", {
      taskIds: [mine, hidden],
      change: { kind: "priority", priority: "HIGH" },
    }).expect(404);
    expect(answer.body.code).toBe("NOT_FOUND");
    expect(await read(mine)).toMatchObject({ priority: "NONE" });
  });

  it("tells a stranger nothing about a task in the trash (review)", async () => {
    const hidden = await task("foreign", "Geheim");
    await del(t.app, `/api/tasks/${hidden}`).set("Cookie", cookies.fremd).expect(204);
    const unknown = "018f0000-0000-7000-8000-0000000000ff";
    const [open] = (await board("private")).columns;
    for (const id of [hidden, unknown]) {
      for (const trashed of [true, false]) {
        const answer = await bulk("tom", {
          restore: [
            {
              id,
              projectId: projects.foreign,
              columnId: open?.id,
              position: 0,
              done: false,
              due: null,
              priority: "NONE",
              assigneeIds: [],
              labelIds: [],
              trashed,
            },
          ],
        }).expect(404);
        expect(answer.body.code).toBe("NOT_FOUND");
      }
    }
    expect(await t.prisma.task.count({ where: { id: hidden, deletedAt: { not: null } } })).toBe(1);
  });

  it("changes nothing when the user only reads one of the tasks", async () => {
    const team = (
      await post(t.app, `/api/projects/${projects.team}/tasks`)
        .set("Cookie", cookies.tom)
        .send({ title: "Server prüfen" })
        .expect(201)
    ).body.id as string;
    const readOnly = await task("private", "Router tauschen");
    // Max reads Anna's project and edits nothing there; the team project lets him edit.
    await bulk("max", { taskIds: [team, readOnly], change: { kind: "trash" } }).expect(403);
    expect(await read(team)).toMatchObject({ title: "Server prüfen" });
    expect(await read(readOnly)).toMatchObject({ title: "Router tauschen" });
  });

  it("changes nothing when one task cannot take the change", async () => {
    // Fremd may be responsible in the team project, which everybody sees, but not in Anna's.
    const team = await task("team", "Server prüfen");
    const own = await task("private", "Router tauschen");
    await bulk("tom", {
      taskIds: [team, own],
      change: { kind: "assignee", userId: ids.fremd, add: true },
    }).expect(400);
    expect((await read(team)).assignees).toEqual([]);
    expect(await t.prisma.notification.count({ where: { userId: ids.fremd } })).toBe(0);
  });

  it("needs a session and sound input", async () => {
    const id = await task("private", "Router tauschen");
    await post(t.app, "/api/tasks/bulk")
      .send({ taskIds: [id], change: { kind: "trash" } })
      .expect(401);
    const send = (body: object) => bulk("anna", body).expect(400);
    await send({ taskIds: [], change: { kind: "trash" } });
    await send({
      taskIds: Array.from({ length: BULK_MAX + 1 }, () => id),
      change: { kind: "trash" },
    });
    await send({ taskIds: ["keine-id"], change: { kind: "trash" } });
    await send({ taskIds: [id], change: { kind: "rename", title: "A" } });
    await send({ taskIds: [id], change: { kind: "priority", priority: "URGENT" } });
    await send({ taskIds: [id], change: { kind: "due", due: { date: "2030-02-30", time: null } } });
    await send({ taskIds: [id], change: { kind: "trash" }, restore: [] });
    await send({ restore: [] });
    expect(await read(id)).toMatchObject({ title: "Router tauschen" });
  });
});

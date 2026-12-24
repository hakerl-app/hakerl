import { readdir, rm } from "node:fs/promises";

import type { TaskDetails, TaskSummary, TrashedTask } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { TrashService } from "../src/trash/trash.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Trash and archive (A13, spec 3). Rights follow the project (spec 4.1).
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access, Chef is the admin.

const DAY_MS = 24 * 60 * 60 * 1000;

let t: TestApp;
let dir: string;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp();
  dir = process.env["ATTACHMENTS_DIR"] ?? "";
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const name of await readdir(dir)) await rm(`${dir}/${name}`);
  const ids = {} as Record<Who, string>;
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await post(t.app, "/api/projects")
    .set("Cookie", cookies.anna)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await put(t.app, `/api/projects/${projectId}/shares`)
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

async function createTask(title: string, extra: object = {}): Promise<TaskDetails> {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title, ...extra })
    .expect(201);
  return response.body as TaskDetails;
}

const trash = (who: Who, id: string) =>
  del(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).expect(204);

async function boardTitles(who: Who = "anna"): Promise<string[]> {
  const board = await get(t.app, `/api/projects/${projectId}/board`)
    .set("Cookie", cookies[who])
    .expect(200);
  return (board.body.tasks as TaskSummary[]).map((task) => task.title);
}

async function trashList(who: Who = "anna"): Promise<TrashedTask[]> {
  const response = await get(t.app, `/api/projects/${projectId}/trash`)
    .set("Cookie", cookies[who])
    .expect(200);
  return response.body as TrashedTask[];
}

async function archiveTitles(who: Who = "anna"): Promise<string[]> {
  const response = await get(t.app, `/api/projects/${projectId}/archive`)
    .set("Cookie", cookies[who])
    .expect(200);
  return (response.body as TaskSummary[]).map((task) => task.title);
}

/** Pretends the task was deleted that many days ago. */
const deletedDaysAgo = (id: string, days: number) =>
  t.prisma.task.update({
    where: { id },
    data: { deletedAt: new Date(Date.now() - days * DAY_MS) },
  });

describe("trash: restore for 30 days (A13)", () => {
  it("keeps a deleted task with all its parts and brings it back to its place", async () => {
    await createTask("Erste");
    const task = await createTask("Router tauschen", { description: "Wichtig" });
    await createTask("Dritte");
    await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Gerät bestellen" })
      .expect(201);
    await post(t.app, `/api/tasks/${task.id}/comments`)
      .set("Cookie", cookies.tom)
      .send({ body: "Ist bestellt." })
      .expect(201);
    await post(t.app, `/api/tasks/${task.id}/attachments`)
      .query({ name: "Angebot.pdf" })
      .set("Cookie", cookies.anna)
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("%PDF-1.7"))
      .expect(201);

    await trash("tom", task.id);
    expect(await boardTitles()).toEqual(["Erste", "Dritte"]);
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.anna).expect(404);

    const [entry] = await trashList("tom");
    expect(entry).toMatchObject({ id: task.id, title: "Router tauschen" });
    expect(Date.parse(entry?.purgeAt ?? "") - Date.parse(entry?.deletedAt ?? "")).toBe(30 * DAY_MS);

    // Anybody who may edit the project restores, not only the person who deleted.
    const restored = await post(t.app, `/api/tasks/${task.id}/restore`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(restored.body).toMatchObject({
      id: task.id,
      description: "Wichtig",
      position: task.position,
      columnId: task.columnId,
      subtasks: [{ title: "Gerät bestellen" }],
      attachments: [{ name: "Angebot.pdf" }],
      commentCount: 1,
    });
    expect(await boardTitles()).toEqual(["Erste", "Router tauschen", "Dritte"]);
    expect(await trashList()).toEqual([]);
    // Restoring twice finds nothing in the trash.
    await post(t.app, `/api/tasks/${task.id}/restore`).set("Cookie", cookies.anna).expect(404);
  });

  it("lists the most recently deleted task first", async () => {
    const older = await createTask("Zuerst gelöscht");
    const newer = await createTask("Zuletzt gelöscht");
    await trash("anna", older.id);
    await trash("anna", newer.id);
    await deletedDaysAgo(older.id, 3);
    expect((await trashList()).map((entry) => entry.title)).toEqual([
      "Zuletzt gelöscht",
      "Zuerst gelöscht",
    ]);
  });

  it("restores on day 29 but no longer after 30 days", async () => {
    const inTime = await createTask("Vor 29 Tagen gelöscht");
    const tooLate = await createTask("Vor 31 Tagen gelöscht");
    await trash("anna", inTime.id);
    await trash("anna", tooLate.id);
    await deletedDaysAgo(inTime.id, 29);
    await deletedDaysAgo(tooLate.id, 31);

    expect((await trashList()).map((entry) => entry.title)).toEqual(["Vor 29 Tagen gelöscht"]);
    await post(t.app, `/api/tasks/${tooLate.id}/restore`).set("Cookie", cookies.anna).expect(404);
    await del(t.app, `/api/trash/tasks/${tooLate.id}`).set("Cookie", cookies.anna).expect(404);
    await post(t.app, `/api/tasks/${inTime.id}/restore`).set("Cookie", cookies.anna).expect(200);
    expect(await boardTitles()).toEqual(["Vor 29 Tagen gelöscht"]);
  });
});

describe("trash: deleting for good (A13)", () => {
  async function taskWithFile(title: string): Promise<TaskDetails> {
    const task = await createTask(title);
    await post(t.app, `/api/tasks/${task.id}/attachments`)
      .query({ name: "Angebot.pdf" })
      .set("Cookie", cookies.anna)
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("%PDF-1.7"))
      .expect(201);
    await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Schritt" })
      .expect(201);
    await post(t.app, `/api/tasks/${task.id}/comments`)
      .set("Cookie", cookies.anna)
      .send({ body: "Notiz" })
      .expect(201);
    return task;
  }

  it("lets only the owner delete by hand, and removes rows and files", async () => {
    const task = await taskWithFile("Router tauschen");
    // A task must be in the trash first.
    await del(t.app, `/api/trash/tasks/${task.id}`).set("Cookie", cookies.anna).expect(404);
    await trash("tom", task.id);
    const refused = await del(t.app, `/api/trash/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .expect(403);
    expect(refused.body).toMatchObject({ code: "FORBIDDEN" });
    expect(await readdir(dir)).toHaveLength(1);

    await del(t.app, `/api/trash/tasks/${task.id}`).set("Cookie", cookies.anna).expect(204);
    expect(await t.prisma.task.count()).toBe(0);
    expect(await t.prisma.subtask.count()).toBe(0);
    expect(await t.prisma.comment.count()).toBe(0);
    expect(await t.prisma.attachment.count()).toBe(0);
    expect(await readdir(dir)).toEqual([]);
    await post(t.app, `/api/tasks/${task.id}/restore`).set("Cookie", cookies.anna).expect(404);
  });

  it("empties the trash of tasks whose 30 days are over, and of nothing else", async () => {
    const live = await taskWithFile("Lebt");
    const fresh = await taskWithFile("Vor 29 Tagen gelöscht");
    const expired = await taskWithFile("Vor 31 Tagen gelöscht");
    await trash("anna", fresh.id);
    await trash("anna", expired.id);
    await deletedDaysAgo(fresh.id, 29);
    await deletedDaysAgo(expired.id, 31);

    const service = t.app.get(TrashService);
    expect(await service.purgeExpired()).toBe(1);
    expect(await service.purgeExpired()).toBe(0);

    const left = await t.prisma.task.findMany({ select: { id: true }, orderBy: { id: "asc" } });
    expect(left.map((task) => task.id).sort()).toEqual([live.id, fresh.id].sort());
    expect(await readdir(dir)).toHaveLength(2);
    expect(await t.prisma.attachment.count()).toBe(2);
    // The clock of the caller decides: two days later the second task is due as well.
    expect(await service.purgeExpired(new Date(Date.now() + 2 * DAY_MS))).toBe(1);
    expect(await readdir(dir)).toHaveLength(1);
  });
});

describe("trash: rights (A13, SPEC 4.1)", () => {
  it("keeps the trash from readers", async () => {
    const task = await createTask("Router tauschen");
    await trash("anna", task.id);
    await get(t.app, `/api/projects/${projectId}/trash`).set("Cookie", cookies.max).expect(403);
    await post(t.app, `/api/tasks/${task.id}/restore`).set("Cookie", cookies.max).expect(403);
    await del(t.app, `/api/trash/tasks/${task.id}`).set("Cookie", cookies.max).expect(403);
    expect(await trashList()).toHaveLength(1);
  });

  it.each(["fremd", "chef"] as const)(
    "hides the trash of a private project from %s",
    async (who) => {
      const task = await createTask("Router tauschen");
      await trash("anna", task.id);
      await get(t.app, `/api/projects/${projectId}/trash`).set("Cookie", cookies[who]).expect(404);
      await post(t.app, `/api/tasks/${task.id}/restore`).set("Cookie", cookies[who]).expect(404);
      await del(t.app, `/api/trash/tasks/${task.id}`).set("Cookie", cookies[who]).expect(404);
      expect(await trashList()).toHaveLength(1);
    },
  );

  it("needs a session", async () => {
    const task = await createTask("Router tauschen");
    await trash("anna", task.id);
    await get(t.app, `/api/projects/${projectId}/trash`).expect(401);
    await post(t.app, `/api/tasks/${task.id}/restore`).expect(401);
    await del(t.app, `/api/trash/tasks/${task.id}`).expect(401);
    await get(t.app, `/api/projects/${projectId}/archive`).expect(401);
    await post(t.app, `/api/projects/${projectId}/archive-done`).expect(401);
  });
});

describe("archive: putting done tasks aside (A13)", () => {
  const change = (who: Who, id: string, changes: object) =>
    patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);

  it("takes a done task off the board, keeps it readable and brings it back", async () => {
    const task = await createTask("Router tauschen");
    await createTask("Offen");
    await change("tom", task.id, { done: true }).expect(200);
    const archived = await change("tom", task.id, { archived: true }).expect(200);
    expect(archived.body.archivedAt).toEqual(expect.any(String));

    expect(await boardTitles()).toEqual(["Offen"]);
    // Readers see the archive too.
    expect(await archiveTitles("max")).toEqual(["Router tauschen"]);
    const seen = await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.max).expect(200);
    expect(seen.body).toMatchObject({ done: true, archivedAt: archived.body.archivedAt });

    const back = await change("tom", task.id, { archived: false }).expect(200);
    expect(back.body).toMatchObject({ done: true, archivedAt: null });
    expect(await boardTitles()).toEqual(["Router tauschen", "Offen"]);
    expect(await archiveTitles()).toEqual([]);
  });

  it("archives only done tasks", async () => {
    const task = await createTask("Noch offen");
    const refused = await change("anna", task.id, { archived: true }).expect(400);
    expect(refused.body).toMatchObject({ code: "TASK_NOT_DONE" });
    expect(await archiveTitles()).toEqual([]);
    // Checking off and archiving in one step is fine.
    await change("anna", task.id, { done: true, archived: true }).expect(200);
    expect(await archiveTitles()).toEqual(["Noch offen"]);
  });

  it("takes a task out of the archive when it is reopened", async () => {
    const task = await createTask("Router tauschen");
    await change("anna", task.id, { done: true, archived: true }).expect(200);
    const reopened = await change("anna", task.id, { done: false }).expect(200);
    expect(reopened.body).toMatchObject({ done: false, archivedAt: null });
    expect(await boardTitles()).toEqual(["Router tauschen"]);
  });

  it("archives all done tasks of a project at once", async () => {
    const first = await createTask("Erledigt 1");
    const second = await createTask("Erledigt 2");
    await createTask("Offen");
    await change("anna", first.id, { done: true }).expect(200);
    await change("anna", second.id, { done: true }).expect(200);

    const result = await post(t.app, `/api/projects/${projectId}/archive-done`)
      .set("Cookie", cookies.tom)
      .expect(200);
    expect(result.body).toEqual({ count: 2 });
    expect(await boardTitles()).toEqual(["Offen"]);
    expect((await archiveTitles()).sort()).toEqual(["Erledigt 1", "Erledigt 2"]);
    const again = await post(t.app, `/api/projects/${projectId}/archive-done`)
      .set("Cookie", cookies.tom)
      .expect(200);
    expect(again.body).toEqual({ count: 0 });
  });

  it("keeps archive and trash apart", async () => {
    const task = await createTask("Router tauschen");
    await change("anna", task.id, { done: true, archived: true }).expect(200);
    await trash("anna", task.id);
    expect(await archiveTitles()).toEqual([]);
    expect((await trashList()).map((entry) => entry.title)).toEqual(["Router tauschen"]);
    await post(t.app, `/api/tasks/${task.id}/restore`).set("Cookie", cookies.anna).expect(200);
    // Back where it was: in the archive.
    expect(await archiveTitles()).toEqual(["Router tauschen"]);
    expect(await boardTitles()).toEqual([]);
  });

  it("lets a reader look but not archive, and hides the archive from strangers", async () => {
    const task = await createTask("Router tauschen");
    await change("anna", task.id, { done: true }).expect(200);
    await change("max", task.id, { archived: true }).expect(403);
    await post(t.app, `/api/projects/${projectId}/archive-done`)
      .set("Cookie", cookies.max)
      .expect(403);
    for (const who of ["fremd", "chef"] as const) {
      await get(t.app, `/api/projects/${projectId}/archive`)
        .set("Cookie", cookies[who])
        .expect(404);
      await post(t.app, `/api/projects/${projectId}/archive-done`)
        .set("Cookie", cookies[who])
        .expect(404);
      await change(who, task.id, { archived: true }).expect(404);
    }
    expect(await archiveTitles()).toEqual([]);
  });
});

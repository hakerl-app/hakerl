import type { ProjectInfo, SidebarCounts, TaskDetails, ViewTask } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The inbox (B3): every user's personal list for tasks without a project.
// Cast: Anna and Max are members, Fremd is a stranger to Anna's things, Chef is the admin.

let t: TestApp;
type Who = "anna" | "max" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
});

afterAll(async () => {
  await t.close();
});

async function inbox(who: Who): Promise<ProjectInfo> {
  return (await get(t.app, "/api/inbox").set("Cookie", cookies[who]).expect(200))
    .body as ProjectInfo;
}

async function addTask(who: Who, projectId: string, title: string, extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies[who])
    .send({ title, ...extra })
    .expect(201);
  return response.body as TaskDetails;
}

async function project(who: Who, name: string, extra: object = {}): Promise<ProjectInfo> {
  const response = await post(t.app, "/api/projects")
    .set("Cookie", cookies[who])
    .send({ name, visibility: "PRIVATE", ...extra })
    .expect(201);
  return response.body as ProjectInfo;
}

describe("everybody has one inbox (B3)", () => {
  it("creates it on first use and returns the same one afterwards", async () => {
    const first = await inbox("anna");
    expect(first).toMatchObject({
      name: "Meine Aufgaben",
      kind: "INBOX",
      visibility: "PRIVATE",
      role: "OWNER",
      owner: { id: ids.anna },
      customer: null,
    });
    expect((await inbox("anna")).id).toBe(first.id);
    // Several requests at the same moment still end with one inbox.
    const many = await Promise.all([inbox("max"), inbox("max"), inbox("max"), inbox("max")]);
    expect(new Set(many.map((entry) => entry.id)).size).toBe(1);
    expect(await t.prisma.project.count({ where: { kind: "INBOX" } })).toBe(2);
    expect(many[0].id).not.toBe(first.id);
  });

  it("is not one of the projects in the list", async () => {
    await inbox("anna");
    await project("anna", "Kunden-Onboarding");
    const list = await get(t.app, "/api/projects").set("Cookie", cookies.anna).expect(200);
    expect((list.body as ProjectInfo[]).map((entry) => entry.name)).toEqual(["Kunden-Onboarding"]);
  });

  it("works with the task routes like any list", async () => {
    const mine = await inbox("anna");
    const task = await addTask("anna", mine.id, "Rückruf wegen Drucker");
    expect(task).toMatchObject({
      projectId: mine.id,
      projectName: "Meine Aufgaben",
      role: "OWNER",
    });
    const board = await get(t.app, `/api/projects/${mine.id}/board`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(board.body.tasks).toMatchObject([{ title: "Rückruf wegen Drucker" }]);
  });

  it("belongs to its owner alone: nobody else reaches it, not even the admin", async () => {
    const mine = await inbox("anna");
    const task = await addTask("anna", mine.id, "Privat");
    for (const who of ["max", "fremd", "chef"] as const) {
      await get(t.app, `/api/projects/${mine.id}`).set("Cookie", cookies[who]).expect(404);
      await get(t.app, `/api/projects/${mine.id}/board`).set("Cookie", cookies[who]).expect(404);
      await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies[who]).expect(404);
      await post(t.app, `/api/projects/${mine.id}/tasks`)
        .set("Cookie", cookies[who])
        .send({ title: "Von außen" })
        .expect(404);
    }
    await get(t.app, "/api/inbox").expect(401);
  });

  it("cannot be renamed, shared or handed over", async () => {
    const mine = await inbox("anna");
    const fixed = (response: { body: unknown }) => {
      expect(response.body).toMatchObject({ code: "INBOX_FIXED" });
    };
    fixed(
      await patch(t.app, `/api/projects/${mine.id}`)
        .set("Cookie", cookies.anna)
        .send({ name: "Posteingang" })
        .expect(400),
    );
    fixed(
      await patch(t.app, `/api/projects/${mine.id}`)
        .set("Cookie", cookies.anna)
        .send({ visibility: "TEAM" })
        .expect(400),
    );
    fixed(
      await put(t.app, `/api/projects/${mine.id}/shares`)
        .set("Cookie", cookies.anna)
        .send({ users: [{ userId: ids.max, role: "READ" }] })
        .expect(400),
    );
    fixed(
      await post(t.app, `/api/projects/${mine.id}/owner`)
        .set("Cookie", cookies.anna)
        .send({ userId: ids.max })
        .expect(400),
    );
    expect(await inbox("anna")).toMatchObject({ name: "Meine Aufgaben", visibility: "PRIVATE" });
    await get(t.app, `/api/projects/${mine.id}`).set("Cookie", cookies.max).expect(404);
  });

  it("stays with a blocked user: the admin cannot hand it to somebody else", async () => {
    const mine = await inbox("anna");
    await project("anna", "Kunden-Onboarding");
    await patch(t.app, `/api/users/${ids.anna}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);
    const ownerless = await get(t.app, "/api/admin/projects/ownerless")
      .set("Cookie", cookies.chef)
      .expect(200);
    expect((ownerless.body as { name: string }[]).map((entry) => entry.name)).toEqual([
      "Kunden-Onboarding",
    ]);
    await post(t.app, `/api/admin/projects/${mine.id}/owner`)
      .set("Cookie", cookies.chef)
      .send({ userId: ids.max })
      .expect(404);
  });

  it("is never created by hand", async () => {
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Zweiter Eingang", visibility: "PRIVATE", kind: "INBOX" })
      .expect(400);
    // A simple list is a kind of its own (B5).
    expect(await project("anna", "Einkauf", { kind: "LIST" })).toMatchObject({ kind: "LIST" });
    expect(await project("anna", "Kunden-Onboarding")).toMatchObject({ kind: "PROJECT" });
  });
});

describe("the inbox in views and counters (B2, B3)", () => {
  it("shows inbox tasks in the views under the name „Meine Aufgaben“ and counts the open ones", async () => {
    const mine = await inbox("anna");
    await addTask("anna", mine.id, "Mit Stern", { starred: true });
    const done = await addTask("anna", mine.id, "Erledigt");
    await patch(t.app, `/api/tasks/${done.id}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    const other = await project("anna", "Kunden-Onboarding");
    await addTask("anna", other.id, "Im Projekt");

    const important = await get(t.app, "/api/views/important")
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(important.body as ViewTask[]).toMatchObject([
      { title: "Mit Stern", projectName: "Meine Aufgaben", role: "OWNER" },
    ]);
    const counts = (await get(t.app, "/api/views/counts").set("Cookie", cookies.anna).expect(200))
      .body as SidebarCounts;
    expect(counts).toMatchObject({ inbox: 1, important: 1 });
    // Max has his own, empty inbox.
    const his = (await get(t.app, "/api/views/counts").set("Cookie", cookies.max).expect(200))
      .body as SidebarCounts;
    expect(his).toMatchObject({ inbox: 0, important: 0 });
  });
});

describe("moving a task out of the inbox (B3)", () => {
  const move = (who: Who, taskId: string, projectId: string) =>
    patch(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies[who]).send({ projectId });

  it("puts the task at the end of the first column of the project", async () => {
    const mine = await inbox("anna");
    const target = await project("anna", "Kunden-Onboarding");
    await addTask("anna", target.id, "Schon da");
    const task = await addTask("anna", mine.id, "Rückruf wegen Drucker", {
      description: "Herr Huber",
      priority: "HIGH",
    });

    const moved = await move("anna", task.id, target.id).expect(200);
    expect(moved.body).toMatchObject({
      id: task.id,
      projectId: target.id,
      projectName: "Kunden-Onboarding",
      description: "Herr Huber",
      priority: "HIGH",
      position: 1,
      role: "OWNER",
    });
    const board = async (id: string) =>
      (
        (await get(t.app, `/api/projects/${id}/board`).set("Cookie", cookies.anna).expect(200)).body
          .tasks as { title: string }[]
      ).map((entry) => entry.title);
    expect(await board(target.id)).toEqual(["Schon da", "Rückruf wegen Drucker"]);
    expect(await board(mine.id)).toEqual([]);
    // And back into the inbox.
    await move("anna", task.id, mine.id).expect(200);
    expect(await board(mine.id)).toEqual(["Rückruf wegen Drucker"]);
  });

  it("needs the right to edit in the project the task goes to", async () => {
    const mine = await inbox("anna");
    const task = await addTask("anna", mine.id, "Rückruf");
    const readOnly = await project("max", "Nur lesen für Anna");
    await put(t.app, `/api/projects/${readOnly.id}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.anna, role: "READ" }] })
      .expect(200);
    const foreign = await project("fremd", "Geheim");

    await move("anna", task.id, readOnly.id).expect(403);
    await move("anna", task.id, foreign.id).expect(404);
    await move("anna", task.id, (await inbox("max")).id).expect(404);
    await move("anna", task.id, "018f0000-0000-7000-8000-000000000000").expect(404);
    await move("anna", task.id, "kein-projekt").expect(400);
    expect(
      (await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.anna).expect(200)).body,
    ).toMatchObject({ projectId: mine.id });
  });

  it("keeps responsible people only if they can see the new project", async () => {
    const shared = await project("anna", "Geteilt");
    await put(t.app, `/api/projects/${shared.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    const solo = await project("anna", "Nur Anna");
    const task = await addTask("anna", shared.id, "Für beide", {
      assigneeIds: [ids.anna, ids.max],
    });

    const moved = await move("anna", task.id, solo.id).expect(200);
    expect((moved.body as TaskDetails).assignees.map((person) => person.id)).toEqual([ids.anna]);
    // Max can no longer open the task.
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.max).expect(404);
  });

  it("lets only the owner move a task into a project of somebody else", async () => {
    // Max edits in Anna's project. Moving a task into his own inbox or project would make him
    // its owner, with the right to delete it and its comments for good.
    const annas = await project("anna", "Kunden-Onboarding");
    await put(t.app, `/api/projects/${annas.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    const task = await addTask("anna", annas.id, "Vertrag prüfen");
    const maxOwn = await project("max", "Von Max");
    await put(t.app, `/api/projects/${maxOwn.id}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.anna, role: "EDIT" }] })
      .expect(200);

    for (const target of [(await inbox("max")).id, maxOwn.id]) {
      const refused = await move("max", task.id, target).expect(403);
      expect(refused.body.code).toBe("FORBIDDEN");
    }
    // The task is still Anna's: in her project, and Max cannot delete it for good.
    expect(
      (await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.anna).expect(200)).body,
    ).toMatchObject({ projectId: annas.id });

    // Within the projects of one owner an editor may move.
    const annasOther = await project("anna", "Intern");
    await put(t.app, `/api/projects/${annasOther.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    await move("max", task.id, annasOther.id).expect(200);
    // The owner herself may give a task away, also into a project of somebody else.
    const given = await move("anna", task.id, maxOwn.id).expect(200);
    expect(given.body).toMatchObject({ projectId: maxOwn.id, role: "EDIT" });
    // And from the own inbox into a shared project of somebody else: the normal way of a note.
    const note = await addTask("anna", (await inbox("anna")).id, "Notiz");
    await move("anna", note.id, maxOwn.id).expect(200);
  });

  it("names the next task of a series only to people who can see it", async () => {
    const shared = await project("anna", "Geteilt");
    await put(t.app, `/api/projects/${shared.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    const weekly = await addTask("anna", shared.id, "Wochenbericht", {
      due: { date: "2026-11-27", time: null },
    });
    await patch(t.app, `/api/tasks/${weekly.id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [5] } })
      .expect(200);
    const done = await patch(t.app, `/api/tasks/${weekly.id}`)
      .set("Cookie", cookies.max)
      .send({ done: true })
      .expect(200);
    const next = (done.body as TaskDetails).nextTask;
    expect(next).toMatchObject({ dueDate: "2026-12-04" });

    // Anna takes the successor into her inbox, where Max has no access.
    await move("anna", next?.id ?? "", (await inbox("anna")).id).expect(200);
    const forMax = await get(t.app, `/api/tasks/${weekly.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect((forMax.body as TaskDetails).nextTask).toBeNull();
    const forAnna = await get(t.app, `/api/tasks/${weekly.id}`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect((forAnna.body as TaskDetails).nextTask).toEqual({ id: next?.id, dueDate: "2026-12-04" });
    // Back in the shared project, Max sees it again.
    await move("anna", next?.id ?? "", shared.id).expect(200);
    const again = await get(t.app, `/api/tasks/${weekly.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect((again.body as TaskDetails).nextTask).toEqual({ id: next?.id, dueDate: "2026-12-04" });
  });
});

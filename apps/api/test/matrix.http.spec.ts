import type { CreatedApiToken, ProjectInfo, TaskDetails, ViewTask } from "@hakerl/shared";
import { MATRIX_LIMIT } from "@hakerl/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The Eisenhower matrix (B10, plan step 10): the open tasks of a user that
// are assigned to them, or lie without anybody responsible in a project they own. Cast: Anna
// looks at her matrix; Max owns a project he shares with her; Fremd has no access.

let t: TestApp;
type Who = "anna" | "max" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com` })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
});

afterAll(async () => {
  await t.close();
});

async function project(who: Who, name: string): Promise<string> {
  return (
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies[who])
        .send({ name, visibility: "PRIVATE" })
        .expect(201)
    ).body as ProjectInfo
  ).id;
}
async function task(who: Who, projectId: string, title: string, body: object = {}) {
  return (
    (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookies[who])
        .send({ title, ...body })
        .expect(201)
    ).body as TaskDetails
  ).id;
}
const matrix = async (who: Who) =>
  (
    (await get(t.app, "/api/views/matrix").set("Cookie", cookies[who]).expect(200))
      .body as ViewTask[]
  ).map((entry) => entry.title);

describe("the tasks of the Eisenhower matrix (B10)", () => {
  it("holds what is assigned to the user and what lies without anybody in their own projects", async () => {
    const own = await project("anna", "Eigenes");
    const his = await project("max", "Seines");
    await put(t.app, `/api/projects/${his}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.anna, role: "EDIT" }] })
      .expect(200);
    // Max may be responsible in Anna's project: he reads it.
    await put(t.app, `/api/projects/${own}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "READ" }] })
      .expect(200);
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body as {
      id: string;
    };

    await task("anna", own, "Eigene ohne Zuständige", { starred: true, priority: "HIGH" });
    await task("anna", inbox.id, "Im Eingang");
    await task("anna", own, "Eigene für Max", { assigneeIds: [ids.max] });
    await task("max", his, "Seine für Anna", { assigneeIds: [ids.anna] });
    await task("max", his, "Seine ohne Zuständige");

    expect((await matrix("anna")).sort()).toEqual(
      ["Eigene ohne Zuständige", "Im Eingang", "Seine für Anna"].sort(),
    );
    const rows = (await get(t.app, "/api/views/matrix").set("Cookie", cookies.anna).expect(200))
      .body as ViewTask[];
    expect(rows.find((row) => row.title === "Seine für Anna")).toMatchObject({
      projectName: "Seines",
      role: "EDIT",
      projectColor: null,
    });
    // Max sees his own: the task without anybody in his project, not Anna's.
    expect((await matrix("max")).sort()).toEqual(
      ["Eigene für Max", "Seine ohne Zuständige"].sort(),
    );
    expect(await matrix("fremd")).toEqual([]);
  });

  it("leaves out what is done, in the trash, archived, or in an archived project", async () => {
    const own = await project("anna", "Eigenes");
    await task("anna", own, "Offen");
    const done = await task("anna", own, "Erledigt");
    await patch(t.app, `/api/tasks/${done}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    const trashed = await task("anna", own, "Im Papierkorb");
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    const archived = await task("anna", own, "Archiviert");
    await patch(t.app, `/api/tasks/${archived}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    await patch(t.app, `/api/tasks/${archived}`)
      .set("Cookie", cookies.anna)
      .send({ archived: true })
      .expect(200);
    expect(await matrix("anna")).toEqual(["Offen"]);

    await post(t.app, `/api/projects/${own}/archive`).set("Cookie", cookies.anna).expect(200);
    expect(await matrix("anna")).toEqual([]);
  });

  it("loses an assigned task when the share is taken away, though the assignment stays", async () => {
    const his = await project("max", "Seines");
    await put(t.app, `/api/projects/${his}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.anna, role: "READ" }] })
      .expect(200);
    const id = await task("max", his, "Für Anna", { assigneeIds: [ids.anna] });
    expect(await matrix("anna")).toEqual(["Für Anna"]);
    await put(t.app, `/api/projects/${his}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [] })
      .expect(200);
    expect(await t.prisma.taskAssignee.count({ where: { taskId: id, userId: ids.anna } })).toBe(1);
    expect(await matrix("anna")).toEqual([]);
  });

  it("needs a session or a token, which may read only", async () => {
    await get(t.app, "/api/views/matrix").expect(401);
    const own = await project("anna", "Eigenes");
    await task("anna", own, "Offen");
    const token = (
      await post(t.app, "/api/auth/tokens")
        .set("Cookie", cookies.anna)
        .send({ name: "Skript", readOnly: true, password: "ein-langes-passwort" })
        .expect(201)
    ).body as CreatedApiToken;
    const read = await request(t.app.getHttpServer())
      .get("/api/views/matrix")
      .set("Authorization", `Bearer ${token.token}`)
      .expect(200);
    expect((read.body as ViewTask[]).map((row) => row.title)).toEqual(["Offen"]);
  });

  it("holds at most 500 tasks", async () => {
    const own = await project("anna", "Viele");
    const column = await t.prisma.column.findFirstOrThrow({ where: { projectId: own } });
    await t.prisma.task.createMany({
      data: Array.from({ length: MATRIX_LIMIT + 5 }, (_, n) => ({
        projectId: own,
        columnId: column.id,
        title: `Aufgabe ${String(n)}`,
        position: n,
        creatorId: ids.anna,
      })),
    });
    expect(await matrix("anna")).toHaveLength(MATRIX_LIMIT);
  });
});

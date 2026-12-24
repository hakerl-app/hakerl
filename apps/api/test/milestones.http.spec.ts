import type { ExportFile, TaskDetails, TaskSummary } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Milestones (C14, spec 4.11): a task that marks an important date, a point in time
// without a start. Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Website", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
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

const create = (body: object) =>
  post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title: "Livegang", ...body });
const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);
const board = async (id = projectId) =>
  (await get(t.app, `/api/projects/${id}/board`).set("Cookie", cookies.anna).expect(200)).body
    .tasks as TaskSummary[];

describe("a milestone (C14)", () => {
  it("is marked and unmarked, and the board says so", async () => {
    const task = (await create({ due: { date: "2026-12-18", time: null } }).expect(201))
      .body as TaskDetails;
    expect(task.milestone).toBe(false);
    await change("tom", task.id, { milestone: true }).expect(200);
    expect((await board())[0]).toMatchObject({ milestone: true, dueDate: "2026-12-18" });
    await change("anna", task.id, { milestone: false }).expect(200);
    expect((await board())[0]?.milestone).toBe(false);
    // Created as a milestone right away.
    const made = (await create({ title: "Abnahme", milestone: true }).expect(201))
      .body as TaskDetails;
    expect(made.milestone).toBe(true);
  });

  it("has no start: marking takes it away, and a start for a milestone is refused", async () => {
    const task = (
      await create({ due: { date: "2026-12-18", time: null }, start: "2026-12-10" }).expect(201)
    ).body as TaskDetails;
    expect((await change("anna", task.id, { milestone: true }).expect(200)).body).toMatchObject({
      milestone: true,
      startDate: null,
    });
    expect((await change("anna", task.id, { start: "2026-12-10" }).expect(400)).body).toMatchObject(
      { code: "MILESTONE_HAS_NO_START" },
    );
    expect((await create({ milestone: true, start: "2026-12-10" }).expect(400)).body).toMatchObject(
      { code: "MILESTONE_HAS_NO_START" },
    );
    // Unmarking and a start in one request is fine.
    expect(
      (await change("anna", task.id, { milestone: false, start: "2026-12-10" }).expect(200)).body,
    ).toMatchObject({ milestone: false, startDate: "2026-12-10" });
    // The database holds the rule too.
    await expect(
      t.prisma.task.update({ where: { id: task.id }, data: { milestone: true } }),
    ).rejects.toThrow();
  });

  it("is marked only with „Bearbeiten“; a stranger finds nothing", async () => {
    const task = (await create({}).expect(201)).body as TaskDetails;
    await change("max", task.id, { milestone: true }).expect(403);
    await change("fremd", task.id, { milestone: true }).expect(404);
    await patch(t.app, `/api/tasks/${task.id}`).send({ milestone: true }).expect(401);
    expect((await board())[0]?.milestone).toBe(false);
  });

  it("stays a milestone in a copy and in the export", async () => {
    const task = (await create({ due: { date: "2026-12-18", time: null } }).expect(201))
      .body as TaskDetails;
    await change("anna", task.id, { milestone: true }).expect(200);
    const copy = (
      await post(t.app, `/api/projects/${projectId}/copy`)
        .set("Cookie", cookies.anna)
        .send({ name: "Kopie" })
        .expect(201)
    ).body.id as string;
    expect((await board(copy))[0]?.milestone).toBe(true);
    const text = (
      await get(t.app, "/api/export?format=json").set("Cookie", cookies.max).expect(200)
    ).text;
    const file = JSON.parse(text) as ExportFile;
    expect(file.projects.find((entry) => entry.name === "Website")?.tasks[0]).toMatchObject({
      milestone: true,
    });
  });
});

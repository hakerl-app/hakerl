import type { BoardInfo, ExportFile, TaskRelationInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Dependencies of tasks (A14, spec 4.11): predecessor and successor, "gehört zu" and
// duplicate, also across projects. Predecessors never form a circle, and a relation is seen
// only by who sees both tasks.
// Anna owns "Website" (Konzept, Umsetzung, Test); Max may edit it and owns "Intern", which
// only he sees; Lena may read "Website"; Fremd has no access.

type Who = "anna" | "max" | "lena" | "fremd";
let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let website: string;
let intern: string;
const task = {} as Record<"konzept" | "umsetzung" | "test" | "geheim", string>;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "lena", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  website = await project("anna", "Website");
  intern = await project("max", "Intern");
  await put(t.app, `/api/projects/${website}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
  task.konzept = await newTask("anna", website, "Konzept");
  task.umsetzung = await newTask("anna", website, "Umsetzung");
  task.test = await newTask("anna", website, "Test");
  task.geheim = await newTask("max", intern, "Geheime Vorarbeit");
});

afterAll(async () => {
  await t.close();
});

async function project(who: Who, name: string) {
  return (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies[who])
      .send({ name, visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
}
async function newTask(who: Who, projectId: string, title: string) {
  return (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies[who])
      .send({ title })
      .expect(201)
  ).body.id as string;
}
const relate = (who: Who, from: string, kind: string, to: string) =>
  post(t.app, `/api/tasks/${from}/relations`)
    .set("Cookie", cookies[who])
    .send({ kind, taskId: to });
const relations = async (who: Who, id: string) =>
  (await get(t.app, `/api/tasks/${id}/relations`).set("Cookie", cookies[who]).expect(200))
    .body as TaskRelationInfo[];
const kinds = async (who: Who, id: string) =>
  (await relations(who, id)).map((entry) => [entry.kind, entry.task.title]);
const board = async (projectId: string) =>
  (await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies.anna).expect(200))
    .body as BoardInfo;

describe("relations of tasks (A14)", () => {
  it("are read from both sides, and predecessors stand on the board", async () => {
    const made = (await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(201))
      .body as TaskRelationInfo[];
    expect(made).toMatchObject([
      { kind: "WAITS_FOR", task: { id: task.konzept, title: "Konzept", projectName: "Website" } },
    ]);
    expect(await kinds("anna", task.konzept)).toEqual([["BLOCKS", "Umsetzung"]]);
    await relate("anna", task.test, "RELATES", task.konzept).expect(201);
    await relate("max", task.test, "DUPLICATE_OF", task.umsetzung).expect(201);
    expect(await kinds("lena", task.test)).toEqual([
      ["RELATES", "Konzept"],
      ["DUPLICATE_OF", "Umsetzung"],
    ]);
    expect(await kinds("lena", task.umsetzung)).toEqual([
      ["WAITS_FOR", "Konzept"],
      ["DUPLICATED_BY", "Test"],
    ]);
    // Only predecessors are lines of the timeline.
    expect((await board(website)).dependencies).toEqual([
      { fromId: task.konzept, toId: task.umsetzung },
    ]);
  });

  it("go across projects, but are seen only by who sees both tasks", async () => {
    // Max: his secret task waits for "Konzept".
    await relate("max", task.geheim, "WAITS_FOR", task.konzept).expect(201);
    expect(await kinds("max", task.konzept)).toEqual([["BLOCKS", "Geheime Vorarbeit"]]);
    const seen = await relations("anna", task.konzept);
    expect(seen).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain(task.geheim);
    // Not on the board of "Website" either: the other task is not on it.
    expect((await board(website)).dependencies).toEqual([]);
    // Anna cannot reach the task of Max at all.
    await relate("anna", task.konzept, "RELATES", task.geheim).expect(404);
  });

  it("never form a circle of predecessors, also over tasks the user does not see", async () => {
    await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(201);
    await relate("anna", task.test, "WAITS_FOR", task.umsetzung).expect(201);
    // Two steps and three steps round.
    const twice = await relate("anna", task.konzept, "WAITS_FOR", task.umsetzung).expect(409);
    expect(twice.body).toMatchObject({ code: "RELATION_EXISTS" });
    const round = await relate("anna", task.konzept, "WAITS_FOR", task.test).expect(400);
    expect(round.body).toMatchObject({ code: "DEPENDENCY_CYCLE" });
    // "Gehört zu" and duplicates may go round.
    await relate("anna", task.konzept, "DUPLICATE_OF", task.test).expect(201);
  });

  it("refuse a circle that runs over a task the user does not see, without naming it", async () => {
    // Max puts his secret task between "Umsetzung" and "Konzept":
    // Umsetzung → Geheime Vorarbeit → Konzept.
    await relate("max", task.geheim, "WAITS_FOR", task.umsetzung).expect(201);
    await relate("max", task.geheim, "BLOCKS", task.konzept).expect(201);
    // Anna sees no relation of "Konzept" or "Umsetzung" ...
    expect(await relations("anna", task.konzept)).toEqual([]);
    // ... and is refused all the same: Konzept → Umsetzung would close the circle.
    const refused = await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(400);
    expect(refused.body).toMatchObject({ code: "DEPENDENCY_CYCLE" });
    expect(JSON.stringify(refused.body)).not.toContain(task.geheim);
    expect(JSON.stringify(refused.body)).not.toContain("Geheime");
  });

  it("are one per pair of tasks, never with itself, and at most fifty per task", async () => {
    await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(201);
    for (const [from, kind, to] of [
      [task.umsetzung, "RELATES", task.konzept],
      [task.konzept, "WAITS_FOR", task.umsetzung],
      [task.konzept, "BLOCKS", task.umsetzung],
    ] as const) {
      expect((await relate("anna", from, kind, to).expect(409)).body).toMatchObject({
        code: "RELATION_EXISTS",
      });
    }
    expect(
      (await relate("anna", task.konzept, "RELATES", task.konzept).expect(400)).body,
    ).toMatchObject({ code: "RELATION_INVALID" });
    await relate("anna", task.konzept, "SOMETHING", task.test).expect(400);
  });

  it("hold the limit of fifty on both tasks, also when made from the other side", async () => {
    // Fifty tasks already wait for "Konzept".
    const { columnId } = await t.prisma.task.findUniqueOrThrow({ where: { id: task.konzept } });
    const many = await t.prisma.task.createManyAndReturn({
      data: Array.from({ length: 50 }, (_, index) => ({
        projectId: website,
        columnId,
        title: `Schritt ${String(index)}`,
        position: 10 + index,
        creatorId: ids.anna,
      })),
      select: { id: true },
    });
    await t.prisma.taskRelation.createMany({
      data: many.map((entry) => ({
        fromTaskId: task.konzept,
        toTaskId: entry.id,
        type: "BLOCKS" as const,
        creatorId: ids.anna,
      })),
    });
    // "Umsetzung" has none, but "Konzept" is full.
    const refused = await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(400);
    expect(refused.body).toMatchObject({ code: "TOO_MANY_RELATIONS" });
    expect(JSON.stringify(refused.body)).not.toContain(task.konzept);
  });

  it("are not made with a task of an archived project", async () => {
    const old = await project("anna", "Abgeschlossen");
    const archived = await newTask("anna", old, "Altes Konzept");
    await post(t.app, `/api/projects/${old}/archive`).set("Cookie", cookies.anna).expect(200);
    const refused = await relate("anna", task.konzept, "RELATES", archived).expect(400);
    expect(refused.body).toMatchObject({ code: "RELATION_INVALID" });
  });

  it("are made only with „Bearbeiten“ for the task; a stranger finds nothing", async () => {
    await relate("lena", task.umsetzung, "WAITS_FOR", task.konzept).expect(403);
    await relate("fremd", task.umsetzung, "WAITS_FOR", task.konzept).expect(404);
    await get(t.app, `/api/tasks/${task.konzept}/relations`)
      .set("Cookie", cookies.fremd)
      .expect(404);
    await post(t.app, `/api/tasks/${task.umsetzung}/relations`)
      .send({ kind: "WAITS_FOR", taskId: task.konzept })
      .expect(401);
    await get(t.app, `/api/tasks/${task.konzept}/relations`).expect(401);
    // Reading the other task is enough: Max relates his own task to one of "Website".
    await relate("max", task.geheim, "RELATES", task.konzept).expect(201);
  });

  it("are taken away with „Bearbeiten“, and only through one of their tasks", async () => {
    const [made] = (await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(201))
      .body as TaskRelationInfo[];
    const id = made?.id ?? "";
    await del(t.app, `/api/tasks/${task.konzept}/relations/${id}`)
      .set("Cookie", cookies.lena)
      .expect(403);
    await del(t.app, `/api/tasks/${task.test}/relations/${id}`)
      .set("Cookie", cookies.anna)
      .expect(404);
    await del(t.app, `/api/tasks/${task.konzept}/relations/${id}`)
      .set("Cookie", cookies.fremd)
      .expect(404);
    await del(t.app, `/api/tasks/${task.konzept}/relations/${id}`).expect(401);
    expect(
      (
        await del(t.app, `/api/tasks/${task.konzept}/relations/${id}`)
          .set("Cookie", cookies.max)
          .expect(200)
      ).body,
    ).toEqual([]);
    expect(await relations("anna", task.umsetzung)).toEqual([]);
  });

  it("hide while a task is in the trash, and come back with it", async () => {
    await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(201);
    await del(t.app, `/api/tasks/${task.konzept}`).set("Cookie", cookies.anna).expect(204);
    expect(await relations("anna", task.umsetzung)).toEqual([]);
    expect((await board(website)).dependencies).toEqual([]);
    // A task in the trash takes no new relations.
    await relate("anna", task.konzept, "RELATES", task.test).expect(404);
    await t.prisma.task.update({ where: { id: task.konzept }, data: { deletedAt: null } });
    expect(await kinds("anna", task.umsetzung)).toEqual([["WAITS_FOR", "Konzept"]]);
  });

  it("come along in a copy of the project and stand in the export", async () => {
    await relate("anna", task.umsetzung, "WAITS_FOR", task.konzept).expect(201);
    await relate("max", task.geheim, "RELATES", task.konzept).expect(201);
    const copy = (
      await post(t.app, `/api/projects/${website}/copy`)
        .set("Cookie", cookies.anna)
        .send({ name: "Kopie" })
        .expect(201)
    ).body.id as string;
    const copied = await board(copy);
    const id = (title: string) => copied.tasks.find((entry) => entry.title === title)?.id;
    expect(copied.dependencies).toEqual([{ fromId: id("Konzept"), toId: id("Umsetzung") }]);
    // The relation to the task of another project stays with the original.
    expect(await t.prisma.taskRelation.count({ where: { toTaskId: id("Konzept") ?? "" } })).toBe(0);

    const text = (
      await get(t.app, "/api/export?format=json").set("Cookie", cookies.lena).expect(200)
    ).text;
    const file = JSON.parse(text) as ExportFile;
    // Lena exports "Website" only: the relation to the task of Max is not in her file.
    expect(file.relations).toEqual([
      { fromTaskId: task.konzept, toTaskId: task.umsetzung, type: "BLOCKS" },
    ]);
  });

  it("refuse the second of two relations made at the same moment for one pair", async () => {
    const answers = await Promise.all([
      relate("anna", task.umsetzung, "WAITS_FOR", task.konzept),
      relate("max", task.konzept, "WAITS_FOR", task.umsetzung),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(await t.prisma.taskRelation.count()).toBe(1);
  });
});

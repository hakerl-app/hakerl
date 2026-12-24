import { readdir, rm } from "node:fs/promises";

import type { CommentInfo, TaskDetails, TaskHistoryPage } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { recordAudit } from "../src/audit/audit-entry.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The deletion of an account (I6, spec 4.17, plan step 14): an admin
// deletes a blocked account for good. Shared projects need a new owner first. The account's
// own data goes; what it made in projects of others stays with an empty reference; its name
// and id leave the history, templates and the audit log.

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("kein Bild")]);

let t: TestApp;
let dir: string;
let chef: string;
let anna: string;
let max: string;
let chefId: string;
let annaId: string;
let maxId: string;
let team: string;
let teamTask: string;
let own: string;

beforeAll(async () => {
  t = await createTestApp();
  dir = process.env["ATTACHMENTS_DIR"] ?? "";
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const name of await readdir(dir)) await rm(`${dir}/${name}`);
  chefId = (await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" })).id;
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  maxId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  chef = await t.login("chef@example.com");
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
  const project = async (cookie: string, name: string, visibility: "PRIVATE" | "TEAM") =>
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookie)
        .send({ name, visibility })
        .expect(201)
    ).body.id as string;
  const task = async (cookie: string, projectId: string, title: string) =>
    (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookie)
        .send({ title })
        .expect(201)
    ).body.id as string;

  // Max works in Anna's team project: a task with both responsible, a comment and a file.
  team = await project(anna, "Intern", "TEAM");
  teamTask = await task(max, team, "Router tauschen");
  await patch(t.app, `/api/tasks/${teamTask}`)
    .set("Cookie", max)
    .send({ assigneeIds: [maxId, annaId] })
    .expect(200);
  await post(t.app, `/api/tasks/${teamTask}/comments`)
    .set("Cookie", max)
    .send({ body: "Ersatzgerät liegt im Lager." })
    .expect(201);
  await post(t.app, `/api/tasks/${teamTask}/attachments`)
    .query({ name: "Rack.png" })
    .set("Content-Type", "application/octet-stream")
    .set("Cookie", max)
    .send(PNG)
    .expect(201);

  // His own private project with a file, and two templates of it.
  own = await project(max, "Privat Max", "PRIVATE");
  const privateTask = await task(max, own, "Steuer erledigen");
  await post(t.app, `/api/tasks/${privateTask}/attachments`)
    .query({ name: "Beleg.png" })
    .set("Content-Type", "application/octet-stream")
    .set("Cookie", max)
    .send(PNG)
    .expect(201);
  await post(t.app, "/api/task-templates")
    .set("Cookie", max)
    .send({ taskId: privateTask, name: "Für alle", visibility: "TEAM" })
    .expect(201);
  await post(t.app, "/api/task-templates")
    .set("Cookie", max)
    .send({ taskId: privateTask, name: "Nur meins", visibility: "PRIVATE" })
    .expect(201);
});

afterAll(async () => {
  await t.close();
});

const block = (id: string) =>
  patch(t.app, `/api/users/${id}`).set("Cookie", chef).send({ disabled: true }).expect(200);
const remove = (id: string, name: string, cookie = chef) =>
  post(t.app, `/api/users/${id}/delete`).set("Cookie", cookie).send({ name });

/** Rows of all tables that still hold this text, as "table: count". */
async function rowsWith(text: string): Promise<string[]> {
  const tables = await t.prisma.$queryRaw<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`;
  const found: string[] = [];
  for (const { name } of tables) {
    const [row] = await t.prisma.$queryRawUnsafe<{ count: bigint }[]>(
      `SELECT count(*) AS count FROM "${name}" AS r WHERE r::text LIKE $1`,
      `%${text}%`,
    );
    if (row && row.count > 0n) found.push(`${name}: ${String(row.count)}`);
  }
  return found;
}

describe("deleting an account (I6)", () => {
  it("is only for admins, never the own account, and only for a blocked one", async () => {
    await remove(maxId, "Max Steiner", anna).expect(403);
    await post(t.app, `/api/users/${maxId}/delete`).send({ name: "Max Steiner" }).expect(401);
    expect((await remove(chefId, "Chef").expect(400)).body).toMatchObject({ code: "OWN_ACCOUNT" });
    expect((await remove(maxId, "Max Steiner").expect(409)).body).toMatchObject({
      code: "USER_NOT_BLOCKED",
    });
    await block(maxId);
    expect((await remove(maxId, "Max").expect(400)).body).toMatchObject({
      code: "NAME_MISMATCH",
    });
    await remove(maxId, "").expect(400);
    await remove("018f0000-0000-7000-8000-000000000099", "Niemand").expect(404);
    expect(await t.prisma.user.count({ where: { id: maxId } })).toBe(1);
  });

  it("waits until every shared project of the account has a new owner", async () => {
    const shared = (
      await post(t.app, "/api/projects")
        .set("Cookie", max)
        .send({ name: "Geteilt", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    await put(t.app, `/api/projects/${shared}/shares`)
      .set("Cookie", max)
      .send({ users: [{ userId: annaId, role: "EDIT" }] })
      .expect(200);
    const forAll = (
      await post(t.app, "/api/projects")
        .set("Cookie", max)
        .send({ name: "Für alle sichtbar", visibility: "TEAM" })
        .expect(201)
    ).body.id as string;
    await block(maxId);
    const refused = await remove(maxId, "Max Steiner").expect(409);
    expect(refused.body).toMatchObject({
      code: "USER_HAS_SHARED_PROJECTS",
      projects: [
        { id: forAll, name: "Für alle sichtbar" },
        { id: shared, name: "Geteilt" },
      ],
    });
    // Nothing went yet.
    expect(await t.prisma.project.count({ where: { ownerId: maxId } })).toBe(3);
    for (const id of [shared, forAll]) {
      await post(t.app, `/api/admin/projects/${id}/owner`)
        .set("Cookie", chef)
        .send({ userId: annaId })
        .expect(200);
    }
    await remove(maxId, " Max Steiner ").expect(204);
    expect(await t.prisma.project.count({ where: { id: { in: [shared, forAll] } } })).toBe(2);
  });

  it("deletes the account and its own data, and keeps what others work with", async () => {
    const [kept, gone] = await Promise.all([
      t.prisma.attachment.findFirstOrThrow({ where: { taskId: teamTask } }),
      t.prisma.attachment.findFirstOrThrow({ where: { task: { projectId: own } } }),
    ]);
    expect((await readdir(dir)).sort()).toEqual([kept.storageKey, gone.storageKey].sort());
    // Anna shares a list with him: the audit log keeps the share as "<id>:EDIT".
    const listed = (
      await post(t.app, "/api/projects")
        .set("Cookie", anna)
        .send({ name: "Mit Max", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    await put(t.app, `/api/projects/${listed}/shares`)
      .set("Cookie", anna)
      .send({ users: [{ userId: maxId, role: "EDIT" }] })
      .expect(200);
    // The admin has a template of the same name as his template for the team. Whether two
    // Greek names are the same the database decides with its lower() (with ICU "ΟΔΟΣ" ends in
    // a final sigma, without it not); either way the deletion goes through.
    await post(t.app, "/api/task-templates")
      .set("Cookie", chef)
      .send({ taskId: teamTask, name: "FÜR ALLE", visibility: "PRIVATE" })
      .expect(201);
    await post(t.app, "/api/task-templates")
      .set("Cookie", chef)
      .send({ taskId: teamTask, name: "ΟΔΟΣ", visibility: "PRIVATE" })
      .expect(201);
    const ownTask = await t.prisma.task.findFirstOrThrow({ where: { projectId: own } });
    await post(t.app, "/api/task-templates")
      .set("Cookie", max)
      .send({ taskId: ownTask.id, name: "οδοσ", visibility: "TEAM" })
      .expect(201);
    // His Microsoft account and his address for mails go with him (F2, F6).
    await t.prisma.user.update({
      where: { id: maxId },
      data: {
        microsoftOid: "oid-von-max",
        microsoftName: "max@firma.example",
        microsoftLinkedAt: new Date(),
        mailKey: "m4xk3y8x2q7a",
      },
    });
    await recordAudit(t.prisma, {
      kind: "MICROSOFT_LINKED",
      actorId: maxId,
      targetUserId: maxId,
    });
    await block(maxId);
    await remove(maxId, "Max Steiner").expect(204);

    // The account and everything of its own.
    expect(await t.prisma.user.count({ where: { id: maxId } })).toBe(0);
    expect(await t.prisma.project.count({ where: { id: own } })).toBe(0);
    expect(await readdir(dir)).toEqual([kept.storageKey]);
    const users = (await get(t.app, "/api/users").set("Cookie", chef).expect(200)).body as {
      id: string;
    }[];
    expect(users.map((user) => user.id)).not.toContain(maxId);

    // His work in Anna's project stays, without his name.
    const task = (await get(t.app, `/api/tasks/${teamTask}`).set("Cookie", anna).expect(200))
      .body as TaskDetails;
    expect(task.creator).toBeNull();
    expect(task.assignees.map((person) => person.id)).toEqual([annaId]);
    expect(task.attachments).toEqual([
      expect.objectContaining({ creator: null, name: "Rack.png" }),
    ]);
    const comments = (
      await get(t.app, `/api/tasks/${teamTask}/comments`).set("Cookie", anna).expect(200)
    ).body as CommentInfo[];
    expect(comments).toEqual([
      expect.objectContaining({ author: null, body: "Ersatzgerät liegt im Lager." }),
    ]);
    const history = (
      await get(t.app, `/api/tasks/${teamTask}/history`).set("Cookie", anna).expect(200)
    ).body as TaskHistoryPage;
    expect(history.entries.every((entry) => entry.actor === null)).toBe(true);
    const assigned = history.entries.find((entry) => entry.field === "assignees");
    expect(assigned?.after).toEqual(
      expect.arrayContaining([
        { id: null, name: null },
        { id: annaId, name: "Anna Kern" },
      ]),
    );

    // The template for the team stays with the admin, with a number where its name was
    // taken; the private one went with him.
    const templates = await t.prisma.taskTemplate.findMany({
      select: { name: true, ownerId: true },
      orderBy: { name: "asc" },
    });
    expect(templates.every((template) => template.ownerId === chefId)).toBe(true);
    const names = templates.map((template) => template.name);
    expect(names).toHaveLength(4);
    expect(names).toEqual(expect.arrayContaining(["FÜR ALLE", "Für alle (2)", "ΟΔΟΣ"]));
    expect(names.filter((name) => name === "οδοσ" || name === "οδοσ (2)")).toHaveLength(1);

    // The audit log keeps kind and time; the deletion names no one.
    const about = await t.prisma.auditEvent.findMany({
      where: { kind: { in: ["USER_CREATED", "LOGIN_SUCCEEDED", "USER_BLOCKED"] } },
    });
    const his = about.filter((entry) => entry.actorId === null && entry.targetUserId === null);
    expect(his.length).toBeGreaterThanOrEqual(2);
    for (const entry of his)
      expect(entry).toMatchObject({ ip: null, userAgent: null, details: null });
    const deleted = await t.prisma.auditEvent.findFirstOrThrow({ where: { kind: "USER_DELETED" } });
    expect(deleted).toMatchObject({
      actorId: chefId,
      targetUserId: null,
      details: { projects: 1, templates: 2 },
    });

    // No table holds his id, address or name any more.
    expect(await rowsWith(maxId)).toEqual([]);
    expect(await rowsWith("max@example.com")).toEqual([]);
    expect(await rowsWith("Max Steiner")).toEqual([]);
    expect(await rowsWith("oid-von-max")).toEqual([]);
    expect(await rowsWith("max@firma.example")).toEqual([]);
    expect(await rowsWith("m4xk3y8x2q7a")).toEqual([]);
  });

  it("also deletes a blocked admin, while another admin stays", async () => {
    const otherId = (
      await t.createUser({ email: "zweit@example.com", name: "Zweiter Admin", role: "ADMIN" })
    ).id;
    await block(otherId);
    await remove(otherId, "Zweiter Admin").expect(204);
    expect(await t.prisma.user.count({ where: { role: "ADMIN" } })).toBe(1);
  });
});

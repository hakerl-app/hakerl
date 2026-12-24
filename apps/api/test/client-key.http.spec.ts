import type { TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, patch, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// A device that worked without a connection sends its new tasks later (H2, spec 4.27).
// The answer can get lost on the way: with the key of the device no task is made twice.

const KEY = "3b0c8a52-5a0f-4c9e-9d57-2f3f1a6b7c8d";

let t: TestApp;
const cookies: Record<string, string> = {};
let projectId: string;

beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "tom"]) {
    await t.createUser({ email: `${who}@example.com` });
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = await project("anna", "TEAM");
});
afterAll(async () => {
  await t.close();
});

const cookie = (who: string) => cookies[who] ?? "";
async function project(who: string, visibility: "TEAM" | "PRIVATE"): Promise<string> {
  const response = await post(t.app, "/api/projects")
    .set("Cookie", cookie(who))
    .send({ name: `Projekt ${visibility}`, visibility })
    .expect(201);
  return response.body.id as string;
}
const send = (who: string, body: object, target = projectId) =>
  post(t.app, `/api/projects/${target}/tasks`).set("Cookie", cookie(who)).send(body);

describe("the key of a new task (H2)", () => {
  it("makes one task, however often the request comes", async () => {
    const first = (await send("anna", { title: "Router", clientKey: KEY }).expect(201))
      .body as TaskDetails;
    const again = (await send("anna", { title: "Router", clientKey: KEY }).expect(201))
      .body as TaskDetails;
    expect(again.id).toBe(first.id);
    expect(await t.prisma.task.count()).toBe(1);
    // The history says "created" once.
    expect(await t.prisma.taskEvent.count({ where: { kind: "CREATED" } })).toBe(1);
  });

  it("makes one task of many requests at the same moment", async () => {
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => send("anna", { title: "Router", clientKey: KEY })),
    );
    expect(answers.map(({ status }) => status)).toEqual(Array.from({ length: 6 }, () => 201));
    expect(new Set(answers.map(({ body }) => (body as TaskDetails).id)).size).toBe(1);
    expect(await t.prisma.task.count()).toBe(1);
  });

  it("belongs to the person: the same key of somebody else is another task", async () => {
    await send("anna", { title: "Von Anna", clientKey: KEY }).expect(201);
    const other = await send("tom", { title: "Von Tom", clientKey: KEY }).expect(201);
    expect((other.body as TaskDetails).title).toBe("Von Tom");
    expect(await t.prisma.task.count()).toBe(2);
  });

  it("says that a task was made that is in the trash by now, or cannot be read", async () => {
    const made = (await send("anna", { title: "Weg", clientKey: KEY }).expect(201))
      .body as TaskDetails;
    await del(t.app, `/api/tasks/${made.id}`).set("Cookie", cookie("anna")).expect(204);
    const again = await send("anna", { title: "Weg", clientKey: KEY }).expect(409);
    expect(again.body.code).toBe("ALREADY_CREATED");
    expect(await t.prisma.task.count()).toBe(1);

    const key = "7f0c8a52-5a0f-4c9e-9d57-2f3f1a6b7c8d";
    await send("tom", { title: "Von Tom", clientKey: key }).expect(201);
    await patch(t.app, `/api/projects/${projectId}`)
      .set("Cookie", cookie("anna"))
      .send({ visibility: "PRIVATE" })
      .expect(200);
    const gone = await send("tom", { title: "Von Tom", clientKey: key }).expect(409);
    expect(gone.body.code).toBe("ALREADY_CREATED");
    expect(JSON.stringify(gone.body)).not.toContain("Von Tom");
  });

  it("needs the rights of every new task, and a real key", async () => {
    const secret = await project("tom", "PRIVATE");
    await send("anna", { title: "Fremd", clientKey: KEY }, secret).expect(404);
    await send("anna", { title: "Router", clientKey: "1" }).expect(400);
    expect(await t.prisma.task.count()).toBe(0);
    // Nothing of the refused request is left behind: the key works in a project of their own.
    await send("anna", { title: "Fremd", clientKey: KEY }).expect(201);
  });
});

import type { CommentInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Comments (A11) inherit the rights of their task (spec 4.1).
// Cast: Anna owns the project, Max reads, Tom and Tina edit, Fremd has no access, Chef is the
// admin.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "tina" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "tina", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: `${who[0]?.toUpperCase() ?? ""}${who.slice(1)} Muster`,
        role: who === "chef" ? "ADMIN" : "MEMBER",
      })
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
        { userId: ids.tina, role: "EDIT" },
      ],
    })
    .expect(200);
  const task = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title: "Router tauschen" })
    .expect(201);
  taskId = task.body.id;
});

afterAll(async () => {
  await t.close();
});

async function comment(who: Who, body: string, mentionIds?: string[]): Promise<CommentInfo> {
  const response = await post(t.app, `/api/tasks/${taskId}/comments`)
    .set("Cookie", cookies[who])
    .send({ body, ...(mentionIds ? { mentionIds } : {}) })
    .expect(201);
  return response.body as CommentInfo;
}

async function list(who: Who): Promise<CommentInfo[]> {
  const response = await get(t.app, `/api/tasks/${taskId}/comments`)
    .set("Cookie", cookies[who])
    .expect(200);
  return response.body as CommentInfo[];
}

describe("writing and reading comments (A11)", () => {
  it("shows comments oldest first with author, and counts them on the task", async () => {
    const first = await comment("tom", "Ersatzgerät ist bestellt.");
    await comment("anna", "Danke!\nTermin folgt.");
    expect(first).toMatchObject({
      taskId,
      body: "Ersatzgerät ist bestellt.",
      author: { id: ids.tom, name: "Tom Muster" },
      mentions: [],
      editedAt: null,
      canEdit: true,
      canDelete: true,
    });

    const seen = await list("max");
    expect(seen.map((entry) => entry.body)).toEqual([
      "Ersatzgerät ist bestellt.",
      "Danke!\nTermin folgt.",
    ]);
    // A reader may neither change nor remove anything.
    expect(seen.map((entry) => [entry.canEdit, entry.canDelete])).toEqual([
      [false, false],
      [false, false],
    ]);

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0]).toMatchObject({ commentCount: 2 });
  });

  it("keeps the text exactly as written: it is text, not markup", async () => {
    const body = '<script>alert(1)</script> & "Zitat" **kein Fett**';
    expect((await comment("tom", body)).body).toBe(body);
  });

  it("refuses empty and overlong comments and unknown fields", async () => {
    const send = (payload: object) =>
      post(t.app, `/api/tasks/${taskId}/comments`).set("Cookie", cookies.tom).send(payload);
    await send({ body: "   " }).expect(400);
    await send({ body: "x".repeat(5001) }).expect(400);
    await send({}).expect(400);
    await send({ body: "x", authorId: ids.anna }).expect(400);
    expect(await list("tom")).toEqual([]);
  });
});

describe("mentions (A11, SPEC 4.1)", () => {
  it("stores the people named with @, also readers of the project", async () => {
    const created = await comment("tom", "@Max Muster bitte ansehen, @Anna Muster zur Info.", [
      ids.max,
      ids.anna,
      ids.max,
    ]);
    expect(created.mentions).toEqual([
      { id: ids.anna, name: "Anna Muster" },
      { id: ids.max, name: "Max Muster" },
    ]);
    expect(await t.prisma.commentMention.count()).toBe(2);
  });

  it("refuses to mention somebody without access to the project", async () => {
    const response = await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies.tom)
      .send({ body: "@Fremd Muster schau mal", mentionIds: [ids.fremd] })
      .expect(400);
    expect(response.body).toMatchObject({ code: "MENTION_WITHOUT_ACCESS" });
    // Also the admin has no access to a private project of somebody else.
    await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies.tom)
      .send({ body: "@Chef Muster schau mal", mentionIds: [ids.chef] })
      .expect(400);
    expect(await list("tom")).toEqual([]);
  });

  it("drops a mention whose name no longer stands in the text", async () => {
    const created = await comment("tom", "Doch ohne Namen.", [ids.max]);
    expect(created.mentions).toEqual([]);
  });

  it("keeps the name as written when the person is renamed later", async () => {
    await comment("tom", "@Max Muster bitte prüfen", [ids.max]);
    await t.prisma.user.update({ where: { id: ids.max }, data: { name: "Maximilian Muster" } });
    const [seen] = await list("anna");
    expect(seen?.mentions).toEqual([{ id: ids.max, name: "Max Muster" }]);
  });
});

describe("changing and removing comments (A11)", () => {
  it("lets only the author change a comment and marks it as edited", async () => {
    const created = await comment("tom", "@Max Muster bitte prüfen", [ids.max]);
    const edit = (who: Who, payload: object) =>
      patch(t.app, `/api/comments/${created.id}`).set("Cookie", cookies[who]).send(payload);

    await edit("tina", { body: "Gekapert" }).expect(403);
    await edit("anna", { body: "Auch die Besitzerin nicht" }).expect(403);
    await edit("max", { body: "Leser" }).expect(403);

    const updated = await edit("tom", {
      body: "@Tina Muster bitte prüfen",
      mentionIds: [ids.tina],
    }).expect(200);
    expect(updated.body).toMatchObject({
      body: "@Tina Muster bitte prüfen",
      mentions: [{ id: ids.tina, name: "Tina Muster" }],
      canEdit: true,
    });
    expect(updated.body.editedAt).toEqual(expect.any(String));
    expect((await list("anna")).map((entry) => entry.body)).toEqual(["@Tina Muster bitte prüfen"]);
  });

  it("lets the author and the owner remove a comment, nobody else", async () => {
    const byTom = await comment("tom", "Von Tom");
    const byTina = await comment("tina", "Von Tina");
    // What each person is told matches what the API allows.
    const rights = async (who: Who) =>
      Object.fromEntries((await list(who)).map((entry) => [entry.body, entry.canDelete]));
    expect(await rights("tina")).toEqual({ "Von Tom": false, "Von Tina": true });
    expect(await rights("anna")).toEqual({ "Von Tom": true, "Von Tina": true });

    await del(t.app, `/api/comments/${byTom.id}`).set("Cookie", cookies.tina).expect(403);
    await del(t.app, `/api/comments/${byTom.id}`).set("Cookie", cookies.max).expect(403);
    await del(t.app, `/api/comments/${byTom.id}`).set("Cookie", cookies.tom).expect(204);
    await del(t.app, `/api/comments/${byTina.id}`).set("Cookie", cookies.anna).expect(204);
    expect(await list("anna")).toEqual([]);
    await del(t.app, `/api/comments/${byTom.id}`).set("Cookie", cookies.tom).expect(404);
  });

  it("takes the right to change own comments away with the role", async () => {
    const created = await comment("tom", "Von Tom");
    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.tom, role: "READ" }] })
      .expect(200);
    const [seen] = await list("tom");
    expect(seen).toMatchObject({ canEdit: false, canDelete: false });
    await patch(t.app, `/api/comments/${created.id}`)
      .set("Cookie", cookies.tom)
      .send({ body: "Nachträglich" })
      .expect(403);
    await del(t.app, `/api/comments/${created.id}`).set("Cookie", cookies.tom).expect(403);
  });
});

describe("rights (A11, SPEC 4.1)", () => {
  it("lets a reader read but not write", async () => {
    await comment("tom", "Sichtbar für Max");
    expect(await list("max")).toHaveLength(1);
    const refused = await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies.max)
      .send({ body: "Leser schreibt" })
      .expect(403);
    expect(refused.body).toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(["fremd", "chef"] as const)(
    "hides the comments of a private project from %s",
    async (who) => {
      const created = await comment("tom", "Vertraulich");
      await get(t.app, `/api/tasks/${taskId}/comments`).set("Cookie", cookies[who]).expect(404);
      await post(t.app, `/api/tasks/${taskId}/comments`)
        .set("Cookie", cookies[who])
        .send({ body: "Von außen" })
        .expect(404);
      await patch(t.app, `/api/comments/${created.id}`)
        .set("Cookie", cookies[who])
        .send({ body: "Von außen" })
        .expect(404);
      await del(t.app, `/api/comments/${created.id}`).set("Cookie", cookies[who]).expect(404);
      expect((await list("anna")).map((entry) => entry.body)).toEqual(["Vertraulich"]);
    },
  );

  it("needs a session", async () => {
    const created = await comment("tom", "Vertraulich");
    await get(t.app, `/api/tasks/${taskId}/comments`).expect(401);
    await post(t.app, `/api/tasks/${taskId}/comments`).send({ body: "x" }).expect(401);
    await patch(t.app, `/api/comments/${created.id}`).send({ body: "x" }).expect(401);
    await del(t.app, `/api/comments/${created.id}`).expect(401);
  });

  it("hides the comments of a task in the trash", async () => {
    const created = await comment("tom", "Vor dem Löschen");
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    await get(t.app, `/api/tasks/${taskId}/comments`).set("Cookie", cookies.anna).expect(404);
    await del(t.app, `/api/comments/${created.id}`).set("Cookie", cookies.tom).expect(404);
    // The comment itself stays: the task can still be restored.
    expect(await t.prisma.comment.count()).toBe(1);
  });
});

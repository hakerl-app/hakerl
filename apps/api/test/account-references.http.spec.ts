import {
  addDays,
  type AiSummary,
  type CommentInfo,
  dateInZone,
  type ExportFile,
  type TaskDetails,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../src/ai/ai-client.js";
import { DueNotices } from "../src/notifications/due-notices.js";
import { FakeAiClient } from "./ai-model.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// References without an account (I6, plan step 13): what a user made in
// projects of others outlives the deletion of the account. The creator of a task, attachment
// and dependency and the author of a comment can be empty; every place that reads them copes,
// and shows "Gelöschtes Konto".

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const SUMMARY: AiSummary = { kurzfassung: "Der Router wird getauscht.", offenePunkte: [] };
const TODAY = dateInZone(new Date(), "Europe/Vienna");

let t: TestApp;
const model = new FakeAiClient();
let anna: string;
let max: string;
let annaId: string;
let maxId: string;
let projectId: string;
let first: string;
let second: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  model.answerWith(JSON.stringify(SUMMARY));
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" })).id;
  maxId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
  await put(t.app, "/api/ai/settings/key").set("Cookie", anna).send({ apiKey: KEY }).expect(200);
  await put(t.app, "/api/ai/settings").set("Cookie", anna).send({ enabled: true }).expect(200);
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", anna)
      .send({ name: "Kunden-Onboarding", visibility: "TEAM" })
      .expect(201)
  ).body.id as string;
  // Max makes two tasks, a dependency, a comment and a link in Anna's project.
  const task = async (title: string) =>
    (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", max)
        .send({ title, due: { date: addDays(TODAY, -1), time: null } })
        .expect(201)
    ).body.id as string;
  first = await task("Router tauschen");
  second = await task("Firewall prüfen");
  await post(t.app, `/api/tasks/${second}/relations`)
    .set("Cookie", max)
    .send({ kind: "WAITS_FOR", taskId: first })
    .expect(201);
  await post(t.app, `/api/tasks/${first}/comments`)
    .set("Cookie", max)
    .send({ body: "Ersatzgerät liegt im Lager." })
    .expect(201);
  await post(t.app, `/api/tasks/${first}/links`)
    .set("Cookie", max)
    .send({ url: "https://example.com/router" })
    .expect(201);
});

afterAll(async () => {
  await t.close();
});

/** What the deletion of Max's account leaves behind (step 14 does it for real). */
async function emptyReferences(): Promise<void> {
  await t.prisma.task.updateMany({ where: { creatorId: maxId }, data: { creatorId: null } });
  await t.prisma.comment.updateMany({ where: { authorId: maxId }, data: { authorId: null } });
  await t.prisma.attachment.updateMany({ where: { creatorId: maxId }, data: { creatorId: null } });
  await t.prisma.taskRelation.updateMany({
    where: { creatorId: maxId },
    data: { creatorId: null },
  });
  await t.prisma.taskEvent.updateMany({ where: { actorId: maxId }, data: { actorId: null } });
}

describe("references without an account (I6)", () => {
  it("lets the database keep what an account made, with an empty reference", async () => {
    // The foreign keys empty themselves when the user row goes (ON DELETE SET NULL).
    const columns = await t.prisma.$queryRaw<{ table: string; rule: string }[]>`
      SELECT tc.table_name AS "table", rc.delete_rule AS rule
      FROM information_schema.referential_constraints rc
      JOIN information_schema.table_constraints tc ON tc.constraint_name = rc.constraint_name
      WHERE rc.constraint_name IN ('tasks_creator_id_fkey', 'comments_author_id_fkey',
        'attachments_creator_id_fkey', 'task_relations_creator_id_fkey')
      ORDER BY 1`;
    expect(columns).toEqual([
      { table: "attachments", rule: "SET NULL" },
      { table: "comments", rule: "SET NULL" },
      { table: "task_relations", rule: "SET NULL" },
      { table: "tasks", rule: "SET NULL" },
    ]);
  });

  it("shows the task, its comments, attachments, dependencies and history", async () => {
    await emptyReferences();
    const task = (await get(t.app, `/api/tasks/${first}`).set("Cookie", anna).expect(200))
      .body as TaskDetails;
    expect(task.creator).toBeNull();
    expect(task.attachments).toEqual([expect.objectContaining({ creator: null, kind: "LINK" })]);
    const comments = (
      await get(t.app, `/api/tasks/${first}/comments`).set("Cookie", anna).expect(200)
    ).body as CommentInfo[];
    expect(comments).toEqual([
      expect.objectContaining({
        author: null,
        body: "Ersatzgerät liegt im Lager.",
        canEdit: false,
      }),
    ]);
    await get(t.app, `/api/tasks/${second}/relations`).set("Cookie", anna).expect(200);
    const history = (await get(t.app, `/api/tasks/${first}/history`).set("Cookie", anna)).body as {
      entries: { actor: unknown }[];
    };
    expect(history.entries.length).toBeGreaterThan(0);
    expect(history.entries.every((entry) => entry.actor === null)).toBe(true);
    await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", anna).expect(200);
    await get(t.app, "/api/search?q=Router").set("Cookie", anna).expect(200);
  });

  it("names a deleted account in the export (F1)", async () => {
    await emptyReferences();
    const file = (
      await get(t.app, `/api/projects/${projectId}/export?format=json`)
        .set("Cookie", anna)
        .expect(200)
    ).body as ExportFile;
    const task = file.projects[0]?.tasks.find((entry) => entry.title === "Router tauschen");
    expect(task).toMatchObject({
      creator: "Gelöschtes Konto",
      comments: [expect.objectContaining({ author: "Gelöschtes Konto" })],
    });
    const csv = (
      await get(t.app, `/api/projects/${projectId}/export?format=csv`)
        .set("Cookie", anna)
        .expect(200)
    ).text;
    expect(csv).toContain("Gelöschtes Konto");
  });

  it("gives the AI the text without a name", async () => {
    await emptyReferences();
    await post(t.app, `/api/ai/tasks/${first}/summary`).set("Cookie", anna).expect(200);
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]?.input).toContain("Gelöschtes Konto");
    expect(model.requests[0]?.input).not.toContain("Max Steiner");
  });

  it("tells nobody in place of the empty creator, and the others as before", async () => {
    await emptyReferences();
    // Done, reopened and a new comment: the creator used to be told; now nobody is.
    await patch(t.app, `/api/tasks/${first}`).set("Cookie", anna).send({ done: true }).expect(200);
    await patch(t.app, `/api/tasks/${first}`).set("Cookie", anna).send({ done: false }).expect(200);
    await post(t.app, `/api/tasks/${first}/comments`)
      .set("Cookie", anna)
      .send({ body: "Wer übernimmt das jetzt?" })
      .expect(201);
    expect(await t.prisma.notification.count()).toBe(0);
    // Somebody responsible is still told.
    await patch(t.app, `/api/tasks/${first}`)
      .set("Cookie", anna)
      .send({ assigneeIds: [annaId] })
      .expect(200);
    await post(t.app, `/api/tasks/${first}/comments`)
      .set("Cookie", max)
      .send({ body: "Ich bin noch da." })
      .expect(201);
    expect(await t.prisma.notification.count({ where: { userId: annaId, type: "COMMENT" } })).toBe(
      1,
    );
  });

  it("reports a task without responsible people and creator to nobody in the morning", async () => {
    const morning = new Date(`${TODAY}T08:00:00.000Z`);
    await t.prisma.user.updateMany({ data: { dueNoticedOn: null } });
    // Before: Max made both overdue tasks and nobody is responsible, so he hears of them.
    expect(await t.app.get(DueNotices).check(morning)).toBe(2);
    await t.prisma.notification.deleteMany();
    await emptyReferences();
    await t.prisma.user.updateMany({ data: { dueNoticedOn: null } });
    expect(await t.app.get(DueNotices).check(morning)).toBe(0);
    expect(await t.prisma.notification.count()).toBe(0);
  });
});

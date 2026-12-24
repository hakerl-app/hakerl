import { type BoardInfo, HISTORY_PAGE, type TaskHistoryPage } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The history of a task (A12). Cast: Anna owns a private project that Max reads and Tom
// edits; Tom owns a team project; Fremd owns a private project nobody else sees.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;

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

async function task(title: string, extra: object = {}) {
  return (
    await post(t.app, `/api/projects/${projects.private}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title, ...extra })
      .expect(201)
  ).body.id as string;
}
const change = (who: Who, id: string, body: object) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(body).expect(200);
const history = async (who: Who, id: string, before?: string) =>
  (
    await get(t.app, `/api/tasks/${id}/history${before ? `?before=${before}` : ""}`)
      .set("Cookie", cookies[who])
      .expect(200)
  ).body as TaskHistoryPage;
/** Kind and field of every entry, oldest first. */
const kinds = async (id: string) =>
  (await history("anna", id)).entries
    .map((entry) => (entry.field ? `${entry.kind}:${entry.field}` : entry.kind))
    .reverse();
/** Puts every entry of a task six minutes into the past: the next change is a new one. */
const later = (taskId: string) =>
  t.prisma.taskEvent.updateMany({
    where: { taskId },
    data: { updatedAt: new Date(Date.now() - 6 * 60 * 1000) },
  });

describe("the history of a task (A12)", () => {
  it("has an entry for every field that changed, with the values before and after", async () => {
    const id = await task("Router tauschen");
    const label = (
      await post(t.app, "/api/labels")
        .set("Cookie", cookies.anna)
        .send({ name: "Netzwerk", color: "blau" })
        .expect(201)
    ).body.id as string;
    await change("anna", id, { title: "Router im Lager tauschen" });
    await change("anna", id, { description: "Geheimer Text" });
    await change("anna", id, { due: { date: "2030-01-10", time: null }, priority: "HIGH" });
    await change("anna", id, { assigneeIds: [ids.tom], labelIds: [label], starred: true });
    await change("anna", id, { start: "2030-01-08", progress: 40 });
    const page = await history("anna", id);
    const byField = new Map(page.entries.map((entry) => [entry.field ?? entry.kind, entry]));
    expect(byField.get("CREATED")).toMatchObject({ actor: { id: ids.anna }, before: null });
    expect(byField.get("title")).toMatchObject({
      before: "Router tauschen",
      after: "Router im Lager tauschen",
    });
    // A description is only "changed": its text is never in the history.
    expect(byField.get("description")).toMatchObject({ before: null, after: null });
    expect(JSON.stringify(page)).not.toContain("Geheimer Text");
    expect(byField.get("due")).toMatchObject({
      before: null,
      after: { date: "2030-01-10", at: null },
    });
    expect(byField.get("priority")).toMatchObject({ before: "NONE", after: "HIGH" });
    expect(byField.get("assignees")).toMatchObject({
      before: [],
      after: [{ id: ids.tom, name: expect.any(String) }],
    });
    expect(byField.get("labels")).toMatchObject({ after: [{ id: label, name: "Netzwerk" }] });
    expect(byField.get("starred")).toMatchObject({ before: false, after: true });
    expect(byField.get("start")).toMatchObject({ after: "2030-01-08" });
    expect(byField.get("progress")).toMatchObject({ before: null, after: 40 });
    // Newest first.
    expect(page.entries.at(-1)?.kind).toBe("CREATED");
  });

  it("folds changes of one field by one person within five minutes into one entry", async () => {
    const id = await task("Router tauschen");
    await change("anna", id, { title: "Router tauschen, bald" });
    await change("anna", id, { title: "Router tauschen, morgen" });
    expect(await kinds(id)).toEqual(["CREATED", "CHANGED:title"]);
    expect((await history("anna", id)).entries[0]).toMatchObject({
      before: "Router tauschen",
      after: "Router tauschen, morgen",
    });
    // Back where it started: the entry goes.
    await change("anna", id, { title: "Router tauschen" });
    expect(await kinds(id)).toEqual(["CREATED"]);
    // Another person, or later than five minutes, makes an entry of its own.
    await change("anna", id, { title: "Eins" });
    await change("tom", id, { title: "Zwei" });
    await later(id);
    await change("tom", id, { title: "Drei" });
    expect(await kinds(id)).toEqual(["CREATED", "CHANGED:title", "CHANGED:title", "CHANGED:title"]);
  });

  it("keeps one entry for a description or a repetition saved again and again (review)", async () => {
    // The description saves itself after every pause in typing. Its entry has no values, so a
    // second save must not look like going back to where it started.
    const id = await task("Router tauschen");
    for (const text of ["Erst", "Erst etwas", "Erst etwas mehr"]) {
      await change("anna", id, { description: text });
      expect(await kinds(id)).toEqual(["CREATED", "CHANGED:description"]);
    }
    const weekly = (weekday: number) => ({
      recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [weekday] },
      due: { date: "2030-01-07", time: null },
    });
    await later(id);
    await change("anna", id, weekly(1));
    await change("anna", id, weekly(2));
    expect((await kinds(id)).filter((kind) => kind === "CHANGED:recurrence")).toHaveLength(1);
  });

  it("names done, archive, a new place, the trash and the way back", async () => {
    const id = await task("Router tauschen");
    const board = (
      await get(t.app, `/api/projects/${projects.private}/board`)
        .set("Cookie", cookies.anna)
        .expect(200)
    ).body as BoardInfo;
    const [open, work] = board.columns;
    await change("anna", id, { columnId: work?.id, position: 0 });
    await change("anna", id, { done: true });
    await change("anna", id, { archived: true });
    await change("anna", id, { done: false });
    await del(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).expect(204);
    await post(t.app, `/api/tasks/${id}/restore`).set("Cookie", cookies.anna).expect(200);
    expect(await kinds(id)).toEqual([
      "CREATED",
      "PLACED",
      "DONE",
      "ARCHIVED",
      "REOPENED",
      "UNARCHIVED",
      "TRASHED",
      "RESTORED",
    ]);
    const placed = (await history("anna", id)).entries.find((entry) => entry.kind === "PLACED");
    expect(placed).toMatchObject({
      before: { columnId: open?.id, column: "Offen", position: 0 },
      after: { columnId: work?.id, column: "In Arbeit", position: 0 },
    });
  });

  it("names the checklist, and the next task of a series", async () => {
    const id = await task("Backup prüfen", { due: { date: "2030-01-07", time: null } });
    const item = (
      await post(t.app, `/api/tasks/${id}/subtasks`)
        .set("Cookie", cookies.anna)
        .send({ title: "Band wechseln" })
        .expect(201)
    ).body as { subtasks: { id: string }[] };
    const subtaskId = item.subtasks[0]?.id ?? "";
    await patch(t.app, `/api/subtasks/${subtaskId}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    await del(t.app, `/api/subtasks/${subtaskId}`).set("Cookie", cookies.anna).expect(200);
    await change("anna", id, {
      recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] },
    });
    const done = (await change("anna", id, { done: true })).body as {
      nextTask: { id: string } | null;
    };
    expect(await kinds(id)).toEqual([
      "CREATED",
      "SUBTASK_ADDED",
      "SUBTASK_CHANGED",
      "SUBTASK_REMOVED",
      "CHANGED:recurrence",
      "DONE",
    ]);
    const next = await history("anna", done.nextTask?.id ?? "");
    expect(next.entries).toMatchObject([
      { kind: "NEXT_IN_SERIES", after: { id, title: "Backup prüfen" } },
    ]);
  });

  it("marks the entries of a change of many tasks", async () => {
    const id = await task("Router tauschen");
    await post(t.app, "/api/tasks/bulk")
      .set("Cookie", cookies.anna)
      .send({ taskIds: [id], change: { kind: "priority", priority: "LOW" } })
      .expect(200);
    expect((await history("anna", id)).entries[0]).toMatchObject({
      field: "priority",
      batch: true,
    });
  });
});

describe("more entries of the history (A12)", () => {
  it("says that a comment or a file came and went, never what the comment says", async () => {
    const id = await task("Router tauschen");
    const comment = (
      await post(t.app, `/api/tasks/${id}/comments`)
        .set("Cookie", cookies.anna)
        .send({ body: "Geheimes Wort" })
        .expect(201)
    ).body as { id: string };
    await del(t.app, `/api/comments/${comment.id}`).set("Cookie", cookies.anna).expect(204);
    const link = (
      await post(t.app, `/api/tasks/${id}/links`)
        .set("Cookie", cookies.anna)
        .send({ url: "https://example.com/handbuch", title: "Handbuch" })
        .expect(201)
    ).body as { attachments: { id: string }[] };
    await del(t.app, `/api/attachments/${link.attachments[0]?.id ?? ""}`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(await kinds(id)).toEqual([
      "CREATED",
      "COMMENT_ADDED",
      "COMMENT_REMOVED",
      "ATTACHMENT_ADDED",
      "ATTACHMENT_REMOVED",
    ]);
    const page = await history("anna", id);
    expect(JSON.stringify(page)).not.toContain("Geheimes Wort");
    expect(page.entries.find((entry) => entry.kind === "ATTACHMENT_ADDED")).toMatchObject({
      after: { name: "Handbuch", kind: "LINK" },
    });
  });

  it("names a dependency in both tasks, the other task only for those who see it", async () => {
    const mine = await task("Router tauschen");
    const theirs = (
      await post(t.app, `/api/projects/${projects.team}/tasks`)
        .set("Cookie", cookies.tom)
        .send({ title: "Server prüfen" })
        .expect(201)
    ).body.id as string;
    const relations = (
      await post(t.app, `/api/tasks/${theirs}/relations`)
        .set("Cookie", cookies.tom)
        .send({ kind: "WAITS_FOR", taskId: mine })
        .expect(201)
    ).body as { id: string }[];
    expect((await history("tom", theirs)).entries[0]).toMatchObject({
      kind: "RELATION_ADDED",
      after: { kind: "WAITS_FOR", id: mine, title: "Router tauschen" },
    });
    expect((await history("anna", mine)).entries[0]).toMatchObject({
      kind: "RELATION_ADDED",
      after: { kind: "BLOCKS", id: theirs, title: "Server prüfen" },
    });
    // Fremd sees the team project, not Anna's: the other task has no name for them.
    expect((await history("fremd", theirs)).entries[0]).toMatchObject({
      after: { kind: "WAITS_FOR", id: null, title: null },
    });
    await del(t.app, `/api/tasks/${theirs}/relations/${relations[0]?.id ?? ""}`)
      .set("Cookie", cookies.tom)
      .expect(200);
    expect((await history("anna", mine)).entries[0]).toMatchObject({ kind: "RELATION_REMOVED" });
  });

  it("starts the history of tasks archived together, and of a copy", async () => {
    const id = await task("Router tauschen");
    await change("anna", id, { done: true });
    await post(t.app, `/api/projects/${projects.private}/archive-done`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(await kinds(id)).toEqual(["CREATED", "DONE", "ARCHIVED"]);
    await task("Switch prüfen");
    const copy = (
      await post(t.app, `/api/projects/${projects.private}/copy`)
        .set("Cookie", cookies.anna)
        .send({ name: "Kopie" })
        .expect(201)
    ).body as { id: string };
    const board = (
      await get(t.app, `/api/projects/${copy.id}/board`).set("Cookie", cookies.anna).expect(200)
    ).body as BoardInfo;
    expect(await kinds(board.tasks[0]?.id ?? "")).toEqual(["CREATED"]);
  });
});

describe("who reads the history (A12)", () => {
  it("is read with Lesen; a stranger finds no task, a guest without session nothing", async () => {
    const id = await task("Router tauschen");
    expect((await history("max", id)).entries).toHaveLength(1);
    await get(t.app, `/api/tasks/${id}/history`).set("Cookie", cookies.fremd).expect(404);
    await get(t.app, `/api/tasks/${id}/history`).expect(401);
    await get(t.app, `/api/tasks/${id}/history?before=quatsch`)
      .set("Cookie", cookies.anna)
      .expect(400);
  });

  it("names a project only for those who see it", async () => {
    const id = await task("Router tauschen");
    // Anna moves her task into the team project; Fremd sees that one, not hers.
    await change("anna", id, { projectId: projects.team });
    const moved = (await history("anna", id)).entries.find((entry) => entry.kind === "MOVED");
    expect(moved).toMatchObject({
      before: { id: projects.private, name: "Kunden-Onboarding" },
      after: { id: projects.team, name: "Intern" },
    });
    const seen = (await history("fremd", id)).entries.find((entry) => entry.kind === "MOVED");
    expect(seen).toMatchObject({
      before: { id: null, name: null },
      after: { id: projects.team, name: "Intern" },
    });
    expect(JSON.stringify(await history("fremd", id))).not.toContain("Kunden-Onboarding");
  });

  it("names a column of an earlier project only for those who see that project (review)", async () => {
    const id = await task("Router tauschen");
    const board = (
      await get(t.app, `/api/projects/${projects.private}/board`)
        .set("Cookie", cookies.anna)
        .expect(200)
    ).body as BoardInfo;
    const [, work] = board.columns;
    await change("anna", id, { columnId: work?.id, position: 0 });
    await change("anna", id, { projectId: projects.team });
    const placed = (who: Who) =>
      history(who, id).then((page) => page.entries.find((entry) => entry.kind === "PLACED"));
    expect(await placed("anna")).toMatchObject({
      before: { column: "Offen" },
      after: { column: "In Arbeit" },
    });
    // Fremd sees the team project now, not the one the card moved in.
    expect(await placed("fremd")).toMatchObject({
      before: { columnId: null, column: null, position: null },
      after: { columnId: null, column: null, position: null },
    });
    expect((await placed("fremd"))?.after).not.toHaveProperty("reordered");
    expect(JSON.stringify(await history("fremd", id))).not.toContain("In Arbeit");
  });

  it("comes in pages, newest first", async () => {
    const id = await task("Router tauschen");
    for (let index = 0; index < HISTORY_PAGE + 4; index += 1) {
      await later(id);
      await change("anna", id, { title: `Titel ${String(index)}` });
    }
    const first = await history("anna", id);
    expect(first.entries).toHaveLength(HISTORY_PAGE);
    expect(first.entries[0]).toMatchObject({ after: `Titel ${String(HISTORY_PAGE + 3)}` });
    const second = await history("anna", id, first.next ?? "");
    expect(second.entries.map((entry) => entry.kind).at(-1)).toBe("CREATED");
    expect(second.next).toBeNull();
    expect(first.entries.length + second.entries.length).toBe(HISTORY_PAGE + 5);
  });
});

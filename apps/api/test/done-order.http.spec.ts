import type { BoardInfo, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Where a task goes that is checked off without a done column, as in a list and the inbox
// (V66, spec 4.4): to the bottom, below everything that is open.

let t: TestApp;
let cookie: string;
let listId: string;

const as = {
  get: (path: string) => get(t.app, path).set("Cookie", cookie),
  post: (path: string, body: object = {}) => post(t.app, path).set("Cookie", cookie).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookie).send(body),
  put: (path: string, body: object) => put(t.app, path).set("Cookie", cookie).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookie),
};

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "anna@example.com", role: "MEMBER" });
  cookie = await t.login("anna@example.com");
  const list = await as
    .post("/api/projects", { name: "Einkauf", kind: "LIST", visibility: "PRIVATE" })
    .expect(201);
  listId = list.body.id;
});

afterAll(async () => {
  await t.close();
});

const board = async (id = listId) =>
  (await as.get(`/api/projects/${id}/board`).expect(200)).body as BoardInfo;
/** The titles as the list shows them, top to bottom; done ones marked "✓". */
async function shown(id = listId, columnId?: string) {
  return (await board(id)).tasks
    .filter((task) => columnId === undefined || task.columnId === columnId)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((task) => (task.done ? `${task.title} ✓` : task.title));
}
async function add(title: string, projectId = listId, extra: object = {}): Promise<TaskDetails> {
  return (await as.post(`/api/projects/${projectId}/tasks`, { title, ...extra }).expect(201))
    .body as TaskDetails;
}
const check = (id: string, done = true) => as.patch(`/api/tasks/${id}`, { done }).expect(200);

describe("checking off in a list (V66)", () => {
  it("puts the task to the bottom, one after the other", async () => {
    const [a, b] = [await add("A"), await add("B")];
    await add("C");
    await check(b.id);
    expect(await shown()).toEqual(["A", "C", "B ✓"]);
    await check(a.id);
    expect(await shown()).toEqual(["C", "B ✓", "A ✓"]);
  });

  it("does the same in the inbox", async () => {
    const inbox = (await as.get("/api/inbox").expect(200)).body as { id: string };
    const a = await add("A", inbox.id);
    await add("B", inbox.id);
    await check(a.id);
    expect(await shown(inbox.id)).toEqual(["B", "A ✓"]);
  });

  it("puts new and reopened tasks behind the open ones, above what is done", async () => {
    const [a, b] = [await add("A"), await add("B")];
    await add("C");
    await check(a.id);
    await check(b.id);
    await add("Neu");
    expect(await shown()).toEqual(["C", "Neu", "A ✓", "B ✓"]);
    await check(b.id, false);
    expect(await shown()).toEqual(["C", "Neu", "B", "A ✓"]);
  });

  it("takes the task back to its old place with the way back, also with gaps in the numbers", async () => {
    const [a, b, c] = [await add("A"), await add("B"), await add("C")];
    await add("D");
    // B goes to the trash for good: its number is free.
    await as.del(`/api/tasks/${b.id}`).expect(204);
    await t.prisma.task.delete({ where: { id: b.id } });
    await check(a.id);
    await check(c.id);
    await add("Neu");
    expect(await shown()).toEqual(["D", "Neu", "A ✓", "C ✓"]);
    await as
      .post(`/api/tasks/${c.id}/undo-done`, { columnId: c.columnId, position: c.position })
      .expect(200);
    expect(await shown()).toEqual(["C", "D", "Neu", "A ✓"]);
    await as
      .post(`/api/tasks/${a.id}/undo-done`, { columnId: a.columnId, position: a.position })
      .expect(200);
    expect(await shown()).toEqual(["A", "C", "D", "Neu"]);
  });

  it("puts the next task of a repetition above what is done", async () => {
    const a = await add("Müll");
    await add("B");
    await as
      .patch(`/api/tasks/${a.id}`, {
        due: { date: "2026-11-30", time: null },
        recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] },
      })
      .expect(200);
    await check(a.id);
    expect(await shown()).toEqual(["B", "Müll", "Müll ✓"]);
  });

  it("puts tasks that come from another project where their state belongs", async () => {
    const other = (
      await as
        .post("/api/projects", { name: "Quelle", kind: "LIST", visibility: "PRIVATE" })
        .expect(201)
    ).body as { id: string };
    const [open, done] = [await add("Offen", other.id), await add("Fertig", other.id)];
    await check(done.id);
    const a = await add("A");
    await add("B");
    await check(a.id);
    await as.patch(`/api/tasks/${done.id}`, { projectId: listId }).expect(200);
    await as.patch(`/api/tasks/${open.id}`, { projectId: listId }).expect(200);
    expect(await shown()).toEqual(["B", "Offen", "A ✓", "Fertig ✓"]);
  });

  it("leaves a place that somebody chose by hand", async () => {
    const a = await add("A");
    await add("B");
    await as.patch(`/api/tasks/${a.id}`, { done: true, position: 0 }).expect(200);
    expect(await shown()).toEqual(["A ✓", "B"]);
  });
});

describe("a board without a done column (V66)", () => {
  /** A project whose last column is an ordinary one, with its first two columns. */
  async function plainBoard() {
    const project = (
      await as.post("/api/projects", { name: "Umzug", visibility: "PRIVATE" }).expect(201)
    ).body as {
      id: string;
    };
    const { columns } = await board(project.id);
    const last = columns.find((column) => column.done);
    await as.patch(`/api/columns/${last?.id ?? ""}`, { done: false }).expect(200);
    return { id: project.id, first: columns[0]?.id ?? "", second: columns[1]?.id ?? "" };
  }

  it("keeps the column and puts the card to its bottom", async () => {
    const { id, first } = await plainBoard();
    const a = await add("A", id);
    await add("B", id);
    const changed = await check(a.id);
    expect(changed.body).toMatchObject({ done: true, columnId: first });
    expect(await shown(id, first)).toEqual(["B", "A ✓"]);
  });

  it("moves the card on the board of a further project too (A17)", async () => {
    const { id, first } = await plainBoard();
    const a = await add("A");
    await as.post(`/api/tasks/${a.id}/projects`, { projectId: id }).expect(201);
    await add("Dort", id);
    await check(a.id);
    expect(await shown(id, first)).toEqual(["Dort", "A ✓"]);
    await add("Neu", id);
    expect(await shown(id, first)).toEqual(["Dort", "Neu", "A ✓"]);
    await check(a.id, false);
    expect(await shown(id, first)).toEqual(["Dort", "Neu", "A"]);
  });

  it("keeps open above done when a deleted column hands its cards on", async () => {
    const { id, first, second } = await plainBoard();
    const a = await add("A", id);
    await add("B", id);
    await check(a.id);
    const c = await add("C", id, { columnId: second });
    await add("D", id, { columnId: second });
    await check(c.id);
    await as.del(`/api/columns/${second}?moveTo=${first}`).expect(200);
    expect(await shown(id, first)).toEqual(["B", "D", "A ✓", "C ✓"]);
  });
});

import type { BoardInfo, ColumnInfo, ProjectInfo, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The done column (C11, spec 4.4): at most one column of a project is marked as the
// place for what is done. Checking off and that column go together.
// Cast: Anna owns a private project that Max reads and Tom edits; Fremd has no access.
// The board has the columns Offen, In Arbeit and Erledigt; "Erledigt" is the done column.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
const columns = {} as Record<"open" | "work" | "done", string>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, role: "MEMBER" })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await as("anna")
    .post("/api/projects", { name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  // Whatever columns a new project starts with: this board has exactly these three.
  const start = (await board()).columns;
  await as("anna")
    .patch(`/api/columns/${start[0]?.id ?? ""}`, { name: "Offen", done: false })
    .expect(200);
  for (const extra of start.slice(1)) {
    await as("anna").del(`/api/columns/${extra.id}`).expect(200);
  }
  columns.open = start[0]?.id ?? "";
  for (const [key, name] of [
    ["work", "In Arbeit"],
    ["done", "Erledigt"],
  ] as const) {
    const all = (await as("anna").post(`/api/projects/${projectId}/columns`, { name }).expect(201))
      .body as ColumnInfo[];
    columns[key] = all.find((column) => column.name === name)?.id ?? "";
  }
  await as("anna").patch(`/api/columns/${columns.done}`, { done: true }).expect(200);
});

afterAll(async () => {
  await t.close();
});

async function board(who: Who = "anna", id = projectId): Promise<BoardInfo> {
  return (await as(who).get(`/api/projects/${id}/board`).expect(200)).body as BoardInfo;
}
/** The titles in each column as the board shows them, top to bottom; done ones marked "✓". */
async function shown(id = projectId) {
  const all = await board("anna", id);
  return Object.fromEntries(
    all.columns.map((column) => [
      column.name,
      all.tasks
        .filter((task) => task.columnId === column.id)
        .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
        .map((task) => (task.done ? `${task.title} ✓` : task.title)),
    ]),
  );
}
async function task(title: string, column: keyof typeof columns = "open"): Promise<string> {
  const created = await as("anna")
    .post(`/api/projects/${projectId}/tasks`, { title, columnId: columns[column] })
    .expect(201);
  return created.body.id as string;
}
const change = (who: Who, id: string, changes: object) =>
  as(who).patch(`/api/tasks/${id}`, changes);

describe("marking the done column (C11)", () => {
  it("tells the board which column it is, and allows one per project", async () => {
    expect((await board("max")).columns.map((column) => [column.name, column.done])).toEqual([
      ["Offen", false],
      ["In Arbeit", false],
      ["Erledigt", true],
    ]);
    // Marking another column takes the mark off the first.
    const answer = await as("tom")
      .patch(`/api/columns/${columns.work}`, { done: true })
      .expect(200);
    expect((answer.body as ColumnInfo[]).map((column) => column.done)).toEqual([
      false,
      true,
      false,
    ]);
    // And it can be taken off altogether.
    await as("anna").patch(`/api/columns/${columns.work}`, { done: false }).expect(200);
    expect((await board()).columns.map((column) => column.done)).toEqual([false, false, false]);
  });

  it("does not change the tasks that are there", async () => {
    await as("anna").patch(`/api/columns/${columns.done}`, { done: false }).expect(200);
    const open = await task("Offen in Erledigt", "done");
    const done = await task("Fertig in Offen");
    await change("anna", done, { done: true }).expect(200);
    await as("anna").patch(`/api/columns/${columns.done}`, { done: true }).expect(200);
    expect(await shown()).toEqual({
      Offen: ["Fertig in Offen ✓"],
      "In Arbeit": [],
      Erledigt: ["Offen in Erledigt"],
    });
    expect(open).toBeTruthy();
  });

  it("is for those who may edit the board, and only for boards", async () => {
    await as("max").patch(`/api/columns/${columns.work}`, { done: true }).expect(403);
    await as("fremd").patch(`/api/columns/${columns.work}`, { done: true }).expect(404);
    await patch(t.app, `/api/columns/${columns.work}`).send({ done: true }).expect(401);
    await as("anna").patch(`/api/columns/${columns.work}`, { done: "ja" }).expect(400);
    expect((await board()).columns.map((column) => column.done)).toEqual([false, false, true]);

    // A list has one column and no done column.
    const list = await as("anna")
      .post("/api/projects", { name: "Einkauf", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    const only = (await board("anna", list.body.id)).columns;
    expect(only.map((column) => column.done)).toEqual([false]);
    const refused = await as("anna")
      .patch(`/api/columns/${only[0]?.id ?? ""}`, { done: true })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "NOT_A_BOARD" });
  });

  it("stays with the column when it is renamed or moved, and goes with it when it is deleted", async () => {
    await as("anna")
      .patch(`/api/columns/${columns.done}`, { name: "Fertig", position: 0 })
      .expect(200);
    expect((await board()).columns.map((column) => [column.name, column.done])).toEqual([
      ["Fertig", true],
      ["Offen", false],
      ["In Arbeit", false],
    ]);
    await as("anna").del(`/api/columns/${columns.done}`).expect(200);
    expect((await board()).columns.map((column) => column.done)).toEqual([false, false]);
    // Without a done column, checking off changes no column.
    const a = await task("A", "work");
    await change("tom", a, { done: true }).expect(200);
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": ["A ✓"] });
  });
});

describe("dragging a card into the done column and out of it (C11, SPEC 4.4)", () => {
  it("checks the task off when it is put into the done column", async () => {
    const [a] = [await task("A"), await task("B", "done")];
    const moved = await change("tom", a, { columnId: columns.done, position: 1 }).expect(200);
    expect(moved.body).toMatchObject({ done: true, columnId: columns.done, position: 1 });
    expect((moved.body as TaskDetails).doneAt).toEqual(expect.any(String));
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": [], Erledigt: ["B ✓", "A ✓"] });
  });

  it("opens the task again when it is put into another column", async () => {
    const a = await task("A", "done");
    expect((await board()).tasks[0]).toMatchObject({ done: true });
    const moved = await change("tom", a, { columnId: columns.work }).expect(200);
    expect(moved.body).toMatchObject({ done: false, doneAt: null, columnId: columns.work });
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": ["A"], Erledigt: [] });
  });

  it("leaves the state alone when a card moves between other columns or within the done column", async () => {
    const [a, b] = [await task("A"), await task("B", "done")];
    await task("C", "done");
    await change("anna", a, { columnId: columns.work }).expect(200);
    await change("anna", b, { position: 1 }).expect(200);
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": ["A"], Erledigt: ["C ✓", "B ✓"] });
  });

  it("refuses a request that says the opposite of the column it names", async () => {
    const [a, b] = [await task("A"), await task("B", "done")];
    await change("anna", a, { columnId: columns.done, done: false }).expect(400);
    await change("anna", b, { columnId: columns.open, done: true }).expect(400);
    // Saying the same is fine.
    await change("anna", a, { columnId: columns.done, done: true }).expect(200);
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": [], Erledigt: ["B ✓", "A ✓"] });
  });
});

describe("checking off and reopening, in whatever view (C11, SPEC 4.4)", () => {
  it("puts a task that is checked off at the top of the done column", async () => {
    const [a, b] = [await task("A"), await task("B", "work")];
    await task("Alt", "done");
    const first = await change("tom", a, { done: true }).expect(200);
    expect(first.body).toMatchObject({ done: true, columnId: columns.done, position: 0 });
    await change("anna", b, { done: true }).expect(200);
    expect(await shown()).toEqual({
      Offen: [],
      "In Arbeit": [],
      Erledigt: ["B ✓", "A ✓", "Alt ✓"],
    });
  });

  it("puts a task that is reopened in the done column at the end of the first other column", async () => {
    await task("Schon da");
    const a = await task("A", "done");
    const reopened = await change("tom", a, { done: false }).expect(200);
    expect(reopened.body).toMatchObject({ done: false, columnId: columns.open, position: 1 });
    expect(await shown()).toEqual({ Offen: ["Schon da", "A"], "In Arbeit": [], Erledigt: [] });

    // The first other column, also when the done column stands first.
    await as("anna").patch(`/api/columns/${columns.done}`, { position: 0 }).expect(200);
    const b = await task("B", "done");
    await change("anna", b, { done: false }).expect(200);
    expect(await shown()).toEqual({ Erledigt: [], Offen: ["Schon da", "A", "B"], "In Arbeit": [] });
  });

  it("leaves a task where it is when it is reopened outside the done column", async () => {
    await as("anna").patch(`/api/columns/${columns.done}`, { done: false }).expect(200);
    const a = await task("A", "work");
    await change("anna", a, { done: true }).expect(200);
    await as("anna").patch(`/api/columns/${columns.done}`, { done: true }).expect(200);
    // Done, but in "In Arbeit": marking the column did not move it. Reopening keeps it there.
    await change("anna", a, { done: false }).expect(200);
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": ["A"], Erledigt: [] });
  });

  it("makes a task done that is created in the done column", async () => {
    const created = await as("tom")
      .post(`/api/projects/${projectId}/tasks`, { title: "Nachgetragen", columnId: columns.done })
      .expect(201);
    expect(created.body).toMatchObject({ done: true, columnId: columns.done });
    expect((created.body as TaskDetails).doneAt).toEqual(expect.any(String));
    // Without a column a new task goes into the first column that is not the done column.
    await as("anna").patch(`/api/columns/${columns.done}`, { position: 0 }).expect(200);
    const plain = await as("tom")
      .post(`/api/projects/${projectId}/tasks`, { title: "Neu" })
      .expect(201);
    expect(plain.body).toMatchObject({ done: false, columnId: columns.open });
  });

  it("creates the next task of a repetition in the column the done one lay in", async () => {
    const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };
    const a = await task("Backup prüfen", "work");
    await change("anna", a, { due: { date: "2026-11-30", time: null }, recurrence: weekly }).expect(
      200,
    );
    const done = await change("tom", a, { done: true }).expect(200);
    expect(done.body).toMatchObject({ done: true, columnId: columns.done });
    expect(await shown()).toEqual({
      Offen: [],
      "In Arbeit": ["Backup prüfen"],
      Erledigt: ["Backup prüfen ✓"],
    });
    const next = (await board()).tasks.find((entry) => !entry.done);
    expect(next).toMatchObject({ dueDate: "2026-12-07", recurring: true });

    // The same when the card is dragged into the done column.
    await change("tom", next?.id ?? "", { columnId: columns.done, position: 0 }).expect(200);
    expect(await shown()).toEqual({
      Offen: [],
      "In Arbeit": ["Backup prüfen"],
      Erledigt: ["Backup prüfen ✓", "Backup prüfen ✓"],
    });
  });

  it("keeps the order of the cards that make room", async () => {
    const titles = ["A", "B", "C"];
    const made = [];
    for (const title of titles) made.push(await task(title));
    for (const title of ["X", "Y"]) await task(title, "done");
    await change("anna", made[1] ?? "", { done: true }).expect(200);
    expect(await shown()).toEqual({
      Offen: ["A", "C"],
      "In Arbeit": [],
      Erledigt: ["B ✓", "X ✓", "Y ✓"],
    });
    const all = (await board()).tasks.filter((entry) => entry.columnId === columns.done);
    expect(new Set(all.map((entry) => entry.position)).size).toBe(3);
  });
});

describe("the done column and other features (C11)", () => {
  it("puts a task that moves to another project where it belongs there", async () => {
    const other = (
      await as("anna").post("/api/projects", { name: "Zweites", visibility: "PRIVATE" }).expect(201)
    ).body as ProjectInfo;
    const there = (await board("anna", other.id)).columns;
    // Make sure the other project has a done column, whatever it started with.
    let doneThere = there.find((column) => column.done)?.id;
    if (!doneThere) {
      const added = (
        await as("anna").post(`/api/projects/${other.id}/columns`, { name: "Fertig" }).expect(201)
      ).body as ColumnInfo[];
      doneThere = added.find((column) => column.name === "Fertig")?.id ?? "";
      await as("anna").patch(`/api/columns/${doneThere}`, { done: true }).expect(200);
    }
    const firstOpen = (await board("anna", other.id)).columns.find((column) => !column.done);
    const [open, done] = [await task("Offen"), await task("Fertig", "done")];
    const movedOpen = await change("anna", open, { projectId: other.id }).expect(200);
    expect(movedOpen.body).toMatchObject({ done: false, columnId: firstOpen?.id });
    const movedDone = await change("anna", done, { projectId: other.id }).expect(200);
    expect(movedDone.body).toMatchObject({ done: true, columnId: doneThere });
  });

  it("does not change what is done when a column is deleted", async () => {
    const [a, b] = [await task("A"), await task("B", "done")];
    // Open tasks move into the done column, done ones out of it: nothing is checked or opened.
    await as("anna").del(`/api/columns/${columns.open}?moveTo=${columns.done}`).expect(200);
    expect(await shown()).toEqual({ "In Arbeit": [], Erledigt: ["B ✓", "A"] });
    await as("anna").del(`/api/columns/${columns.done}?moveTo=${columns.work}`).expect(200);
    // What is done stays below what is open there (V66).
    expect(await shown()).toEqual({ "In Arbeit": ["A", "B ✓"] });
    expect([a, b]).toHaveLength(2);
  });

  it("copies the mark with the project; the copy starts with an empty done column", async () => {
    await task("A");
    await task("B", "done");
    const copied = (
      await as("max").post(`/api/projects/${projectId}/copy`, { name: "Kopie" }).expect(201)
    ).body as ProjectInfo;
    const copy = await board("max", copied.id);
    expect(copy.columns.map((column) => [column.name, column.done])).toEqual([
      ["Offen", false],
      ["In Arbeit", false],
      ["Erledigt", true],
    ]);
    // Every task of a copy starts open, so none lies in the done column.
    const first = copy.columns[0]?.id;
    expect(copy.tasks.map((entry) => [entry.title, entry.done, entry.columnId === first])).toEqual([
      ["A", false, true],
      ["B", false, true],
    ]);
  });

  it("keeps the rights of the board: readers and strangers change nothing", async () => {
    const a = await task("A");
    await change("max", a, { done: true }).expect(403);
    await change("max", a, { columnId: columns.done }).expect(403);
    await change("fremd", a, { done: true }).expect(404);
    await as("max")
      .post(`/api/projects/${projectId}/tasks`, { title: "X", columnId: columns.done })
      .expect(403);
    await as("fremd")
      .post(`/api/projects/${projectId}/tasks`, { title: "X", columnId: columns.done })
      .expect(404);
    expect(await shown()).toEqual({ Offen: ["A"], "In Arbeit": [], Erledigt: [] });
  });
});

describe("corners of the done column found in review (C11, SPEC 4.4)", () => {
  const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };
  const repeating = async (title: string, column: keyof typeof columns) => {
    const id = await task(title, column);
    await change("anna", id, {
      due: { date: "2026-11-30", time: null },
      recurrence: weekly,
    }).expect(200);
    return id;
  };

  it("creates the next task of a series outside the done column, also when the done one lay in it", async () => {
    // An open repeating task inside the done column: deleting its column left it there.
    const a = await repeating("Backup prüfen", "work");
    await as("anna").del(`/api/columns/${columns.work}?moveTo=${columns.done}`).expect(200);
    expect(await shown()).toEqual({ Offen: [], Erledigt: ["Backup prüfen"] });

    await change("tom", a, { done: true }).expect(200);
    // The next one is open, so it stands in the first column that is not the done column.
    expect(await shown()).toEqual({ Offen: ["Backup prüfen"], Erledigt: ["Backup prüfen ✓"] });
    const next = (await board()).tasks.find((entry) => !entry.done);
    expect(next).toMatchObject({ dueDate: "2026-12-07", recurring: true, columnId: columns.open });
  });

  it("moves and checks off a repeating task in one request: the next one is created over there", async () => {
    const other = (
      await as("anna").post("/api/projects", { name: "Zweites", visibility: "PRIVATE" }).expect(201)
    ).body as ProjectInfo;
    const there = (await board("anna", other.id)).columns;
    const doneThere = there.find((column) => column.done);
    const openThere = there.find((column) => !column.done);
    expect(doneThere && openThere).toBeTruthy();
    const a = await repeating("Wartung", "work");

    const moved = await change("anna", a, { projectId: other.id, done: true }).expect(200);
    expect(moved.body).toMatchObject({
      done: true,
      projectId: other.id,
      columnId: doneThere?.id,
      recurring: false,
    });
    // Nothing is left here; over there the done one and, open, the next of the series.
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": [], Erledigt: [] });
    const tasks = (await board("anna", other.id)).tasks;
    expect(tasks).toHaveLength(2);
    expect(tasks.find((entry) => !entry.done)).toMatchObject({
      title: "Wartung",
      dueDate: "2026-12-07",
      recurring: true,
      columnId: openThere?.id,
    });
  });

  it("judges done and column by the column the request names, also when the card lies there", async () => {
    const [a, b] = [await task("A"), await task("B", "done")];
    // B lies in the done column: opening it again while naming that column is a contradiction.
    await change("anna", b, { done: false, columnId: columns.done }).expect(400);
    // A is open: checking it off while naming a column that is not the done column is one too.
    await change("anna", a, { done: true, columnId: columns.work }).expect(400);
    await change("anna", a, { done: true, columnId: columns.open }).expect(400);
    expect(await shown()).toEqual({ Offen: ["A"], "In Arbeit": [], Erledigt: ["B ✓"] });

    // Saying what the column means is fine.
    await change("anna", b, { done: true, columnId: columns.done }).expect(200);
    await change("anna", a, { done: false, columnId: columns.work }).expect(200);
    expect(await shown()).toEqual({ Offen: [], "In Arbeit": ["A"], Erledigt: ["B ✓"] });
    // A card that is done already keeps its state between other columns, also when the
    // request repeats it.
    const c = await task("C", "work");
    await change("anna", c, { done: true }).expect(200);
    await as("anna").patch(`/api/columns/${columns.done}`, { done: false }).expect(200);
    await change("anna", c, { columnId: columns.open }).expect(200);
    await as("anna").patch(`/api/columns/${columns.done}`, { done: true }).expect(200);
    await change("anna", c, { done: true, columnId: columns.work }).expect(200);
    expect((await board()).tasks.find((entry) => entry.id === c)).toMatchObject({
      done: true,
      columnId: columns.work,
    });
  });

  it("keeps a column for open tasks beside the done column", async () => {
    await as("anna").del(`/api/columns/${columns.work}`).expect(200);
    // "Offen" is now the only column that is not the done column: it stays.
    const refused = await as("anna").del(`/api/columns/${columns.open}`).expect(400);
    expect(refused.body.code).toBe("LAST_OPEN_COLUMN");
    // The mark may move to it, because then the other column is free of it.
    await as("anna").patch(`/api/columns/${columns.open}`, { done: true }).expect(200);
    expect((await board()).columns.map((column) => [column.name, column.done])).toEqual([
      ["Offen", true],
      ["Erledigt", false],
    ]);
    // The done column itself can go; the single column that is left cannot take the mark.
    await as("anna").del(`/api/columns/${columns.open}`).expect(200);
    const marked = await as("anna")
      .patch(`/api/columns/${columns.done}`, { done: true })
      .expect(400);
    expect(marked.body.code).toBe("LAST_OPEN_COLUMN");
    // So a new task without a column is always open.
    const created = await as("anna").post(`/api/projects/${projectId}/tasks`, { title: "Neu" });
    expect(created.body).toMatchObject({ done: false, columnId: columns.done });
  });
});

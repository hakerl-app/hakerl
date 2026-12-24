import type { BoardInfo, ColumnInfo, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, oneColumn, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Cards on the board (C1, G2, spec 4.4): the order of the cards is stored on the server
// and is the same for everybody.
// Cast: Anna owns a private project that Max reads and Tom edits; Fremd has no access.
// The board has the columns Offen, In Arbeit and Erledigt.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
const columns = {} as Record<"open" | "work" | "done", string>;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, role: "MEMBER" })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await post(t.app, "/api/projects")
    .set("Cookie", cookies.anna)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await oneColumn(t, projectId);
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  columns.open = (await board("anna")).columns[0]?.id ?? "";
  await patch(t.app, `/api/columns/${columns.open}`)
    .set("Cookie", cookies.anna)
    .send({ name: "Offen" })
    .expect(200);
  for (const [key, name] of [
    ["work", "In Arbeit"],
    ["done", "Erledigt"],
  ] as const) {
    const all = (
      await post(t.app, `/api/projects/${projectId}/columns`)
        .set("Cookie", cookies.anna)
        .send({ name })
        .expect(201)
    ).body as ColumnInfo[];
    columns[key] = all.find((column) => column.name === name)?.id ?? "";
  }
});

afterAll(async () => {
  await t.close();
});

async function board(who: Who): Promise<BoardInfo> {
  return (
    await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies[who]).expect(200)
  ).body as BoardInfo;
}
/** The titles in a column as the board shows them, top to bottom. */
async function titlesIn(column: keyof typeof columns, who: Who = "anna"): Promise<string[]> {
  return (await board(who)).tasks
    .filter((task) => task.columnId === columns[column])
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((task) => task.title);
}
async function task(title: string, column: keyof typeof columns = "open"): Promise<string> {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title, columnId: columns[column] })
    .expect(201);
  return response.body.id as string;
}
const move = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);

describe("ordering cards in a column (C1, SPEC 4.4)", () => {
  it("puts a card at the wanted place and shifts the others", async () => {
    const [a, b, c, d] = [await task("A"), await task("B"), await task("C"), await task("D")];
    expect(await titlesIn("open")).toEqual(["A", "B", "C", "D"]);

    const top = await move("anna", d, { position: 0 }).expect(200);
    expect(top.body).toMatchObject({ id: d, columnId: columns.open, position: 0 });
    expect(await titlesIn("open")).toEqual(["D", "A", "B", "C"]);
    await move("tom", a, { position: 2 }).expect(200);
    expect(await titlesIn("open")).toEqual(["D", "B", "A", "C"]);
    // A place past the end is the end; the same place again changes nothing.
    await move("anna", d, { position: 99 }).expect(200);
    expect(await titlesIn("open")).toEqual(["B", "A", "C", "D"]);
    await move("anna", d, { position: 3 }).expect(200);
    expect(await titlesIn("open")).toEqual(["B", "A", "C", "D"]);
    expect([b, c]).toHaveLength(2);
  });

  it("is the same order for everybody and after loading again", async () => {
    const [a, , c] = [await task("A"), await task("B"), await task("C")];
    await move("tom", c, { position: 0 }).expect(200);
    await move("anna", a, { position: 2 }).expect(200);
    for (const who of ["anna", "max", "tom"] as const) {
      expect(await titlesIn("open", who)).toEqual(["C", "B", "A"]);
      expect(await titlesIn("open", who)).toEqual(["C", "B", "A"]);
    }
  });

  it("does not touch the cards that only made room", async () => {
    const [a, b] = [await task("A"), await task("B")];
    const before = await t.prisma.task.findUniqueOrThrow({ where: { id: a } });
    await move("anna", b, { position: 0 }).expect(200);
    const after = await t.prisma.task.findUniqueOrThrow({ where: { id: a } });
    expect(after.position).toBe(1);
    expect(after.updatedAt).toEqual(before.updatedAt);
  });
});

describe("moving a card to another column (C1, G2)", () => {
  it("goes to the wanted place there, or to the end without one", async () => {
    const [a, b] = [await task("A"), await task("B")];
    await task("X", "work");
    await task("Y", "work");

    const moved = await move("anna", a, { columnId: columns.work, position: 1 }).expect(200);
    expect(moved.body).toMatchObject({ columnId: columns.work, position: 1 });
    expect(await titlesIn("work")).toEqual(["X", "A", "Y"]);
    expect(await titlesIn("open")).toEqual(["B"]);
    // Without a place: the end. "Erledigt" is a field, not the column (SPEC 4.4).
    const toDone = await move("tom", b, { columnId: columns.done }).expect(200);
    expect(toDone.body).toMatchObject({ columnId: columns.done, position: 0, done: false });
    await move("anna", a, { columnId: columns.done }).expect(200);
    expect(await titlesIn("done")).toEqual(["B", "A"]);
  });

  it("can change other fields in the same request", async () => {
    const a = await task("A");
    const changed = await move("anna", a, {
      columnId: columns.done,
      position: 0,
      done: true,
      title: "A fertig",
    }).expect(200);
    expect(changed.body).toMatchObject({
      columnId: columns.done,
      done: true,
      title: "A fertig",
    });
  });

  it("refuses a column of another project and a move to another project in one go", async () => {
    const a = await task("A");
    const other = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Anderes Projekt", visibility: "PRIVATE" })
      .expect(201);
    const foreign = (
      await get(t.app, `/api/projects/${other.body.id}/board`)
        .set("Cookie", cookies.anna)
        .expect(200)
    ).body.columns[0].id as string;
    await move("anna", a, { columnId: foreign }).expect(400);
    await move("anna", a, { columnId: "018f0000-0000-7000-8000-00000000dead" }).expect(400);
    await move("anna", a, { projectId: other.body.id, position: 0 }).expect(400);
    expect(await titlesIn("open")).toEqual(["A"]);
  });
});

describe("tasks the board does not show keep their place (C1, A13)", () => {
  it("counts places among the shown cards and brings hidden ones back where they were", async () => {
    const [a, b, c, d] = [await task("A"), await task("B"), await task("C"), await task("D")];
    // B goes to the trash, C to the archive: the board shows A and D.
    await del(t.app, `/api/tasks/${b}`).set("Cookie", cookies.anna).expect(204);
    await move("anna", c, { done: true, archived: true }).expect(200);
    expect(await titlesIn("open")).toEqual(["A", "D"]);

    // A new card between A and D.
    const e = await task("E", "work");
    await move("anna", e, { columnId: columns.open, position: 1 }).expect(200);
    expect(await titlesIn("open")).toEqual(["A", "E", "D"]);
    // D to the top.
    await move("anna", d, { position: 0 }).expect(200);
    expect(await titlesIn("open")).toEqual(["D", "A", "E"]);

    // Back from trash and archive: every card has a place of its own, A still before D's
    // old neighbours B and C where that still makes sense.
    await post(t.app, `/api/tasks/${b}/restore`).set("Cookie", cookies.anna).expect(200);
    await move("anna", c, { archived: false }).expect(200);
    const all = await titlesIn("open");
    expect([...all].sort()).toEqual(["A", "B", "C", "D", "E"]);
    const positions = (await board("anna")).tasks
      .filter((entry) => entry.columnId === columns.open)
      .map((entry) => entry.position);
    expect(new Set(positions).size).toBe(5);
    expect(all.indexOf("B")).toBeLessThan(all.indexOf("C"));
    expect(a).toBeTruthy();
  });
});

describe("several people drag at the same moment (C1, SPEC 4.4)", () => {
  it("leaves every card at a place of its own", async () => {
    const cards = [];
    for (const title of ["A", "B", "C", "D", "E", "F"]) cards.push(await task(title));
    const answers = await Promise.all([
      move("anna", cards[0] ?? "", { position: 5 }),
      move("tom", cards[5] ?? "", { position: 0 }),
      move("anna", cards[2] ?? "", { columnId: columns.work }),
      move("tom", cards[3] ?? "", { columnId: columns.work, position: 0 }),
      move("anna", cards[1] ?? "", { position: 3 }),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200]);

    const all = (await board("anna")).tasks;
    for (const column of [columns.open, columns.work]) {
      const positions = all.filter((entry) => entry.columnId === column).map((e) => e.position);
      expect(new Set(positions).size, "one place per card").toBe(positions.length);
    }
    expect((await titlesIn("open")).sort()).toEqual(["A", "B", "E", "F"]);
    expect((await titlesIn("work")).sort()).toEqual(["C", "D"]);
  });
});

describe("rights (C1, SPEC 4.1)", () => {
  it("lets readers look but not move, and strangers nothing", async () => {
    const a = await task("A");
    await task("B");
    await move("max", a, { position: 1 }).expect(403);
    await move("max", a, { columnId: columns.work }).expect(403);
    await move("fremd", a, { position: 1 }).expect(404);
    await patch(t.app, `/api/tasks/${a}`).send({ position: 1 }).expect(401);
    expect(await titlesIn("open")).toEqual(["A", "B"]);
  });

  it("refuses unsound places", async () => {
    const a = await task("A");
    await move("anna", a, { position: -1 }).expect(400);
    await move("anna", a, { position: 1.5 }).expect(400);
    await move("anna", a, { columnId: "keine-id" }).expect(400);
    const details = (await get(t.app, `/api/tasks/${a}`).set("Cookie", cookies.anna).expect(200))
      .body as TaskDetails;
    expect(details).toMatchObject({ columnId: columns.open, position: 0 });
  });
});

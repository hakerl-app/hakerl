import { type BoardInfo, type ColumnInfo, COLUMNS_PER_PROJECT } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, oneColumn, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Columns of a board (C1, spec 4.4): freely named; their order is stored on the server
// and is the same for everybody.
// Cast: Anna owns a private project that Max reads and Tom edits; Fremd has no access; Chef is
// the admin.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let firstColumn: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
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
  firstColumn = (await board("anna")).columns[0]?.id ?? "";
});

afterAll(async () => {
  await t.close();
});

async function board(who: Who, project = projectId): Promise<BoardInfo> {
  return (
    await get(t.app, `/api/projects/${project}/board`).set("Cookie", cookies[who]).expect(200)
  ).body as BoardInfo;
}
const names = (columns: readonly ColumnInfo[]) => columns.map((column) => column.name);
const add = (who: Who, name: string, project = projectId) =>
  post(t.app, `/api/projects/${project}/columns`).set("Cookie", cookies[who]).send({ name });
const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/columns/${id}`).set("Cookie", cookies[who]).send(changes);
const remove = (who: Who, id: string, moveTo?: string) =>
  del(t.app, `/api/columns/${id}`)
    .query(moveTo ? { moveTo } : {})
    .set("Cookie", cookies[who]);

/** Adds a column and returns its id. */
async function column(name: string): Promise<string> {
  const all = (await add("anna", name).expect(201)).body as ColumnInfo[];
  const created = all.find((entry) => entry.name === name);
  if (!created) throw new Error("The new column is missing from the answer");
  return created.id;
}
async function task(title: string, columnId: string): Promise<string> {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title, columnId })
    .expect(201);
  return response.body.id as string;
}

describe("columns of a board (C1, SPEC 4.4)", () => {
  it("are added at the end, by everybody who may edit", async () => {
    const afterAnna = (await add("anna", "  In Arbeit  ").expect(201)).body as ColumnInfo[];
    expect(afterAnna).toMatchObject([
      { name: "Aufgaben", position: 0 },
      { name: "In Arbeit", position: 1 },
    ]);
    const afterTom = (await add("tom", "Erledigt").expect(201)).body as ColumnInfo[];
    expect(names(afterTom)).toEqual(["Aufgaben", "In Arbeit", "Erledigt"]);
  });

  it("are renamed; two columns may share a name", async () => {
    const renamed = (await change("tom", firstColumn, { name: "Offen" }).expect(200))
      .body as ColumnInfo[];
    expect(names(renamed)).toEqual(["Offen"]);
    await add("anna", "Offen").expect(201);
    expect(names((await board("max")).columns)).toEqual(["Offen", "Offen"]);
  });

  it("keep one order on the server, the same for everybody", async () => {
    const work = await column("In Arbeit");
    const waiting = await column("Wartet");
    const done = await column("Erledigt");
    expect(names((await change("tom", done, { position: 0 }).expect(200)).body)).toEqual([
      "Erledigt",
      "Aufgaben",
      "In Arbeit",
      "Wartet",
    ]);
    expect(names((await change("anna", done, { position: 2 }).expect(200)).body)).toEqual([
      "Aufgaben",
      "In Arbeit",
      "Erledigt",
      "Wartet",
    ]);
    // A place past the end is the end; name and place can change together.
    const last = (await change("anna", work, { position: 20, name: "Läuft" }).expect(200))
      .body as ColumnInfo[];
    expect(last).toMatchObject([
      { name: "Aufgaben", position: 0 },
      { name: "Erledigt", position: 1 },
      { name: "Wartet", position: 2 },
      { name: "Läuft", position: 3 },
    ]);
    // Everybody with access sees this order, also after loading again.
    for (const who of ["anna", "max", "tom"] as const) {
      expect(names((await board(who)).columns)).toEqual([
        "Aufgaben",
        "Erledigt",
        "Wartet",
        "Läuft",
      ]);
    }
    expect(waiting).toBeTruthy();
  });

  it("are limited in number", async () => {
    await t.prisma.column.createMany({
      data: Array.from({ length: COLUMNS_PER_PROJECT - 1 }, (_, index) => ({
        projectId,
        name: `Spalte ${index + 2}`,
        position: index + 1,
      })),
    });
    expect((await add("anna", "Eine zu viel").expect(400)).body.code).toBe("TOO_MANY_COLUMNS");
  });
});

describe("deleting a column (C1)", () => {
  it("needs no target while the column is empty", async () => {
    const work = await column("In Arbeit");
    const after = (await remove("tom", work).expect(200)).body as ColumnInfo[];
    expect(names(after)).toEqual(["Aufgaben"]);
    await remove("tom", work).expect(404);
  });

  it("moves the tasks to the end of another column, in their order", async () => {
    const work = await column("In Arbeit");
    const done = await column("Erledigt");
    await task("Schon da", done);
    await task("Erste", work);
    await task("Zweite", work);

    // Without a target the tasks would be lost: refused.
    expect((await remove("anna", work).expect(409)).body.code).toBe("COLUMN_NOT_EMPTY");
    // The target must be another column of this project.
    await remove("anna", work, work).expect(400);
    const other = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Anderes Projekt", visibility: "PRIVATE" })
      .expect(201);
    const foreignColumn = (await board("anna", other.body.id)).columns[0]?.id ?? "";
    await remove("anna", work, foreignColumn).expect(400);
    expect((await board("anna")).tasks).toHaveLength(3);

    const after = (await remove("anna", work, done).expect(200)).body as ColumnInfo[];
    expect(after).toMatchObject([
      { name: "Aufgaben", position: 0 },
      { name: "Erledigt", position: 1 },
    ]);
    const inDone = (await board("anna")).tasks
      .filter((entry) => entry.columnId === done)
      .sort((a, b) => a.position - b.position);
    expect(inDone.map((entry) => entry.title)).toEqual(["Schon da", "Erste", "Zweite"]);
  });

  it("takes the tasks in the trash and in the archive along", async () => {
    const work = await column("In Arbeit");
    const trashed = await task("Im Papierkorb", work);
    const archived = await task("Im Archiv", work);
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    await patch(t.app, `/api/tasks/${archived}`)
      .set("Cookie", cookies.anna)
      .send({ done: true, archived: true })
      .expect(200);
    // The column looks empty on the board, but it is not.
    expect((await board("anna")).tasks).toEqual([]);
    expect((await remove("anna", work).expect(409)).body.code).toBe("COLUMN_NOT_EMPTY");

    await remove("anna", work, firstColumn).expect(200);
    // Both come back into the column they were moved to.
    await post(t.app, `/api/tasks/${trashed}/restore`).set("Cookie", cookies.anna).expect(200);
    await patch(t.app, `/api/tasks/${archived}`)
      .set("Cookie", cookies.anna)
      .send({ archived: false })
      .expect(200);
    expect(
      (await board("anna")).tasks.map((entry) => [entry.title, entry.columnId]).sort(),
    ).toEqual([
      ["Im Archiv", firstColumn],
      ["Im Papierkorb", firstColumn],
    ]);
  });

  it("keeps the last column", async () => {
    expect((await remove("anna", firstColumn).expect(400)).body.code).toBe("LAST_COLUMN");
    expect(names((await board("anna")).columns)).toEqual(["Aufgaben"]);
  });
});

describe("lists and the inbox have one fixed column (B3, B5)", () => {
  it("refuse every change to their column", async () => {
    const list = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Einkauf", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body;
    for (const id of [list.body.id as string, inbox.id as string]) {
      const own = (await board("anna", id)).columns[0]?.id ?? "";
      expect((await add("anna", "Zweite", id).expect(400)).body.code).toBe("NOT_A_BOARD");
      expect((await change("anna", own, { name: "Anders" }).expect(400)).body.code).toBe(
        "NOT_A_BOARD",
      );
      expect((await remove("anna", own).expect(400)).body.code).toBe("NOT_A_BOARD");
      expect(names((await board("anna", id)).columns)).toEqual(["Aufgaben"]);
    }
  });
});

describe("rights (C1, SPEC 4.1)", () => {
  it("lets readers look but not change", async () => {
    const work = await column("In Arbeit");
    await add("max", "Von Max").expect(403);
    await change("max", work, { name: "Von Max" }).expect(403);
    await change("max", work, { position: 0 }).expect(403);
    await remove("max", work).expect(403);
    expect(names((await board("max")).columns)).toEqual(["Aufgaben", "In Arbeit"]);
  });

  it("answers somebody without access like for a column that does not exist", async () => {
    const work = await column("In Arbeit");
    const missing = "018f0000-0000-7000-8000-00000000dead";
    for (const who of ["fremd", "chef"] as const) {
      await add(who, "Fremd").expect(404);
      const [renameReal, renameMissing, removeReal, removeMissing] = await Promise.all([
        change(who, work, { name: "Fremd" }),
        change(who, missing, { name: "Fremd" }),
        remove(who, work),
        remove(who, missing),
      ]);
      for (const answer of [renameReal, renameMissing, removeReal, removeMissing]) {
        expect(answer.status).toBe(404);
      }
      expect(renameReal.body).toEqual(renameMissing.body);
      expect(removeReal.body).toEqual(removeMissing.body);
    }
    expect(names((await board("anna")).columns)).toEqual(["Aufgaben", "In Arbeit"]);
  });

  it("needs a session and sound input", async () => {
    const work = await column("In Arbeit");
    await post(t.app, `/api/projects/${projectId}/columns`).send({ name: "Ohne" }).expect(401);
    await patch(t.app, `/api/columns/${work}`).send({ name: "Ohne" }).expect(401);
    await del(t.app, `/api/columns/${work}`).expect(401);

    await add("anna", "   ").expect(400);
    await add("anna", "x".repeat(61)).expect(400);
    await post(t.app, `/api/projects/${projectId}/columns`)
      .set("Cookie", cookies.anna)
      .send({ name: "Mit Extra", position: 0 })
      .expect(400);
    await change("anna", work, { position: -1 }).expect(400);
    await change("anna", "keine-id", { name: "A" }).expect(400);
    await remove("anna", work, "keine-id").expect(400);
  });
});

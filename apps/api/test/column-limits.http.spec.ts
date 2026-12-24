import type { BoardInfo, ColumnInfo, ExportFile, ProjectInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Limits of open cards per column (C13, plan step 4): set with "Bearbeiten",
// shown, never enforced; never on the done column; along with copy, template and export.
// Cast: Anna owns a private board that Max reads and Tom edits; Fremd has no access.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let columns: ColumnInfo[];

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com` })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await post(t.app, "/api/projects")
    .set("Cookie", cookies.anna)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = (project.body as ProjectInfo).id;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  columns = (await board("anna")).columns as ColumnInfo[];
});

afterAll(async () => {
  await t.close();
});

async function board(who: Who, project = projectId): Promise<BoardInfo> {
  return (
    await get(t.app, `/api/projects/${project}/board`).set("Cookie", cookies[who]).expect(200)
  ).body as BoardInfo;
}
const column = (name: string) => {
  const found = columns.find((entry) => entry.name === name);
  if (!found) throw new Error(`no column ${name}`);
  return found;
};
/** Keeps the board as a project template; the answer is the list of templates. */
async function keep(name: string): Promise<string> {
  const list = (
    await post(t.app, "/api/project-templates")
      .set("Cookie", cookies.anna)
      .send({ projectId, name })
      .expect(201)
  ).body as { id: string; name: string }[];
  const found = list.find((entry) => entry.name === name);
  if (!found) throw new Error("The new template is missing from the answer");
  return found.id;
}
const setLimit = (who: Who, columnId: string, body: object) =>
  patch(t.app, `/api/columns/${columnId}`).set("Cookie", cookies[who]).send(body);

describe("the limit of a column (C13)", () => {
  it("is set, changed and taken off with „Bearbeiten“, and every reader sees it", async () => {
    const working = column("In Arbeit");
    const set = await setLimit("tom", working.id, { limit: 3 }).expect(200);
    expect((set.body as ColumnInfo[]).find((entry) => entry.id === working.id)?.limit).toBe(3);
    await setLimit("anna", working.id, { limit: 5 }).expect(200);
    expect((await board("max")).columns.find((entry) => entry.id === working.id)?.limit).toBe(5);
    await setLimit("anna", working.id, { limit: null }).expect(200);
    expect(
      (await board("anna")).columns.find((entry) => entry.id === working.id)?.limit,
    ).toBeNull();
  });

  it("needs a session and „Bearbeiten“, and a board that is not archived", async () => {
    const working = column("In Arbeit");
    await patch(t.app, `/api/columns/${working.id}`).send({ limit: 3 }).expect(401);
    await setLimit("max", working.id, { limit: 3 }).expect(403);
    await setLimit("fremd", working.id, { limit: 3 }).expect(404);
    await post(t.app, `/api/projects/${projectId}/archive`).set("Cookie", cookies.anna).expect(200);
    expect((await setLimit("anna", working.id, { limit: 3 }).expect(409)).body).toMatchObject({
      code: "PROJECT_ARCHIVED",
    });
  });

  it("takes 1 to 99, only on a board, never on the done column", async () => {
    const working = column("In Arbeit");
    for (const limit of [0, 100, 2.5, "3"]) {
      await setLimit("anna", working.id, { limit }).expect(400);
    }
    expect(
      (await setLimit("anna", column("Erledigt").id, { limit: 3 }).expect(400)).body,
    ).toMatchObject({ code: "LIMIT_ON_DONE_COLUMN" });
    // Made the done column in the same change: refused as well.
    expect(
      (await setLimit("anna", working.id, { done: true, limit: 3 }).expect(400)).body,
    ).toMatchObject({ code: "LIMIT_ON_DONE_COLUMN" });
    // A list keeps its one column without a limit.
    const list = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Einkauf", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    const listColumn = (await board("anna", (list.body as ProjectInfo).id)).columns[0];
    expect(
      (await setLimit("anna", listColumn?.id ?? "", { limit: 3 }).expect(400)).body,
    ).toMatchObject({ code: "NOT_A_BOARD" });
    // So does the inbox.
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body as {
      id: string;
    };
    const inboxColumn = (await board("anna", inbox.id)).columns[0];
    expect(
      (await setLimit("anna", inboxColumn?.id ?? "", { limit: 3 }).expect(400)).body,
    ).toMatchObject({ code: "NOT_A_BOARD" });
  });

  it("goes when its column becomes the done column, and the database never holds one there", async () => {
    const working = column("In Arbeit");
    await setLimit("anna", working.id, { limit: 2 }).expect(200);
    await setLimit("anna", working.id, { done: true }).expect(200);
    const after = (await board("anna")).columns.find((entry) => entry.id === working.id);
    expect(after).toMatchObject({ done: true, limit: null });
    await expect(
      t.prisma.column.update({ where: { id: working.id }, data: { wipLimit: 3 } }),
    ).rejects.toThrow();
    await expect(
      t.prisma.column.update({ where: { id: column("Offen").id }, data: { wipLimit: 100 } }),
    ).rejects.toThrow();
  });

  it("refuses no card: making, moving and moving many go past it", async () => {
    const open = column("Offen");
    const working = column("In Arbeit");
    await setLimit("anna", working.id, { limit: 1 }).expect(200);
    for (const title of ["Eins", "Zwei", "Drei"]) {
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookies.anna)
        .send({ title, columnId: working.id })
        .expect(201);
    }
    const other = await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Vier", columnId: open.id })
      .expect(201);
    await patch(t.app, `/api/tasks/${(other.body as { id: string }).id}`)
      .set("Cookie", cookies.anna)
      .send({ columnId: working.id, position: 0 })
      .expect(200);
    const tasks = (await board("anna")).tasks.filter((task) => task.columnId === working.id);
    expect(tasks).toHaveLength(4);

    // Moving many from elsewhere into a board whose first column is full goes as well.
    await setLimit("anna", open.id, { limit: 1 }).expect(200);
    const elsewhere = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Woanders", visibility: "PRIVATE" })
      .expect(201);
    const moving: string[] = [];
    for (const title of ["Fünf", "Sechs"]) {
      const task = await post(t.app, `/api/projects/${(elsewhere.body as ProjectInfo).id}/tasks`)
        .set("Cookie", cookies.anna)
        .send({ title })
        .expect(201);
      moving.push((task.body as { id: string }).id);
    }
    await post(t.app, "/api/tasks/bulk")
      .set("Cookie", cookies.anna)
      .send({ taskIds: moving, change: { kind: "move", projectId } })
      .expect(200);
    const after = (await board("anna")).tasks.filter((task) => moving.includes(task.id));
    expect(after).toHaveLength(2);
  });

  it("goes along with a copy, a project template and the export", async () => {
    const working = column("In Arbeit");
    await setLimit("anna", working.id, { limit: 4 }).expect(200);

    const copy = await post(t.app, `/api/projects/${projectId}/copy`)
      .set("Cookie", cookies.anna)
      .send({ name: "Kopie" })
      .expect(201);
    const copied = await board("anna", (copy.body as ProjectInfo).id);
    expect(copied.columns.map((entry) => [entry.name, entry.limit])).toEqual([
      ["Offen", null],
      ["In Arbeit", 4],
      ["Erledigt", null],
    ]);

    const template = await keep("Mit Höchstzahl");
    const applied = await post(t.app, `/api/project-templates/${template}/apply`)
      .set("Cookie", cookies.anna)
      .send({ name: "Aus Vorlage", start: "2026-12-07" })
      .expect(201);
    const fromTemplate = await board("anna", (applied.body as ProjectInfo).id);
    expect(fromTemplate.columns.find((entry) => entry.name === "In Arbeit")?.limit).toBe(4);

    const file = (
      await get(t.app, "/api/export?format=json").set("Cookie", cookies.anna).expect(200)
    ).body as ExportFile;
    const exported = file.projects.find((entry) => entry.name === "Kunden-Onboarding");
    expect(exported?.columns.find((entry) => entry.name === "In Arbeit")?.limit).toBe(4);
  });

  it("applies a project template saved before limits existed", async () => {
    const id = await keep("Alt");
    // Written as before 1.7.0: columns without the key.
    const row = await t.prisma.projectTemplate.findUniqueOrThrow({ where: { id } });
    const content = row.content as { columns: { name: string; done: boolean }[] };
    await t.prisma.projectTemplate.update({
      where: { id },
      data: {
        content: {
          ...content,
          columns: content.columns.map(({ name, done }) => ({ name, done })),
        },
      },
    });
    const applied = await post(t.app, `/api/project-templates/${id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ name: "Aus alter Vorlage", start: "2026-12-07" })
      .expect(201);
    const columnsNow = (await board("anna", (applied.body as ProjectInfo).id)).columns;
    expect(columnsNow.every((entry) => entry.limit === null)).toBe(true);
  });
});

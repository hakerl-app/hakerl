import { NOTE_BODY_MAX, type NoteInfo, NOTES_PER_PROJECT, TASKS_PER_NOTE } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { excerptOf } from "../src/notes/notes.service.js";
import { TrashService } from "../src/trash/trash.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Notes (C19, spec 4.24). Cast: Anna owns the project, Max reads, Tom edits, Fremd has
// no access.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, name: `${who} Muster`, role: "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = await newProject("Kunden-Onboarding");
  await put(t.app, `/api/projects/${projectId}/shares`)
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

const newProject = async (name: string, who: Who = "anna"): Promise<string> =>
  (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies[who])
      .send({ name, visibility: "PRIVATE" })
      .expect(201)
  ).body.id;
const newTask = async (title: string, project = projectId): Promise<string> =>
  (
    await post(t.app, `/api/projects/${project}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title })
      .expect(201)
  ).body.id;
const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string) => put(t.app, path).set("Cookie", cookies[who]),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const newNote = async (title: string, body = "", project = projectId): Promise<NoteInfo> =>
  (await as("anna").post(`/api/projects/${project}/notes`, { title, body }).expect(201)).body;

describe("notes", () => {
  it("are listed by title with the beginning of their text", async () => {
    await newNote("Übergabe", "# Plan\n\n- [ ] **Router** tauschen\n- [Link](https://x.example)");
    await newNote("Ablauf 10");
    await newNote("Ablauf 9");
    const list = (await as("max").get(`/api/projects/${projectId}/notes`).expect(200)).body;
    expect(list.map((note: { title: string }) => note.title)).toEqual([
      "Ablauf 9",
      "Ablauf 10",
      "Übergabe",
    ]);
    expect(list[2]).toMatchObject({
      excerpt: "Plan Router tauschen Link",
      updatedBy: { id: ids.anna },
    });
    expect(list[2].body).toBeUndefined();
  });

  it("never lets a change overwrite one it did not know about", async () => {
    const note = await newNote("Zugänge", "alt");
    expect(note).toMatchObject({ version: 1, role: "OWNER", projectName: "Kunden-Onboarding" });
    const saved = await as("tom")
      .patch(`/api/notes/${note.id}`, { version: 1, body: "von Tom" })
      .expect(200);
    expect(saved.body).toMatchObject({ version: 2, title: "Zugänge", updatedBy: { id: ids.tom } });
    const late = await as("anna").patch(`/api/notes/${note.id}`, { version: 1, body: "von Anna" });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe("NOTE_CHANGED");
    expect((await as("max").get(`/api/notes/${note.id}`)).body.body).toBe("von Tom");
    const both = await Promise.all(
      ["eins", "zwei"].map((body) =>
        as("anna").patch(`/api/notes/${note.id}`, { version: 2, body }),
      ),
    );
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409]);
  });

  it("follow the rights of the project", async () => {
    const note = await newNote("Geheim", "nur für uns");
    const path = `/api/notes/${note.id}`;
    const taskId = await newTask("Router");
    await as("max").get(path).expect(200);
    await as("max").post(`/api/projects/${projectId}/notes`, { title: "x" }).expect(403);
    await as("max").patch(path, { version: 1, title: "x" }).expect(403);
    await as("max").del(path).expect(403);
    await as("max").put(`${path}/tasks/${taskId}`).expect(403);
    await as("max").del(`${path}/tasks/${taskId}`).expect(403);
    await as("max").get(`/api/projects/${projectId}/notes/trash`).expect(403);
    for (const call of [
      as("fremd").get(path),
      as("fremd").get(`/api/projects/${projectId}/notes`),
      as("fremd").post(`/api/projects/${projectId}/notes`, { title: "x" }),
      as("fremd").patch(path, { version: 1, title: "x" }),
      as("fremd").del(path),
      as("fremd").put(`${path}/tasks/${taskId}`),
      as("fremd").del(`${path}/tasks/${taskId}`),
      as("fremd").get(`/api/tasks/${taskId}/notes`),
      as("fremd").get(`/api/projects/${projectId}/notes/trash`),
      as("fremd").post(`${path}/restore`),
    ]) {
      await call.expect(404);
    }
    await get(t.app, path).expect(401);
  });

  it("take the greatest length, and refuse more, an empty title and the inbox", async () => {
    // The most bytes a character of the basic plane takes in UTF-8 is three.
    await newNote("Lang", "€".repeat(NOTE_BODY_MAX));
    const path = `/api/projects/${projectId}/notes`;
    await as("anna")
      .post(path, { title: "Zu lang", body: "x".repeat(NOTE_BODY_MAX + 1) })
      .expect(400);
    await as("anna").post(path, { title: "  " }).expect(400);
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body.id;
    await as("anna").post(`/api/projects/${inbox}/notes`, { title: "x" }).expect(400);
  });

  it("stop at the most a project holds", async () => {
    await t.prisma.note.createMany({
      data: Array.from({ length: NOTES_PER_PROJECT - 1 }, (_, n) => ({
        projectId,
        title: `Notiz ${n}`,
      })),
    });
    const last = await newNote("Die letzte");
    const more = await as("anna").post(`/api/projects/${projectId}/notes`, { title: "x" });
    expect(more.status).toBe(409);
    expect(more.body.code).toBe("TOO_MANY_NOTES");
    await as("anna").del(`/api/notes/${last.id}`).expect(204);
    await newNote("Doch noch Platz");
    const back = await as("anna").post(`/api/notes/${last.id}/restore`);
    expect(back.body.code).toBe("TOO_MANY_NOTES");
  });

  it("are linked with tasks; what the reader does not see is left out on both sides", async () => {
    const other = await newProject("Intern");
    const own = await newTask("Router");
    const hidden = await newTask("Gehalt", other);
    const note = await newNote("Übergabe");
    const away = await newNote("Intern", "", other);
    await as("anna").put(`/api/notes/${note.id}/tasks/${own}`).expect(200);
    await as("anna").put(`/api/notes/${note.id}/tasks/${own}`).expect(200);
    const linked = await as("anna").put(`/api/notes/${note.id}/tasks/${hidden}`).expect(200);
    await as("anna").put(`/api/notes/${away.id}/tasks/${own}`).expect(200);
    expect(linked.body.tasks.map((task: { title: string }) => task.title)).toEqual([
      "Router",
      "Gehalt",
    ]);
    expect((await as("max").get(`/api/notes/${note.id}`)).body.tasks).toEqual([
      { id: own, title: "Router", done: false },
    ]);
    // Tom may not link a task he cannot read, nor find out that it is linked.
    await as("tom").put(`/api/notes/${note.id}/tasks/${hidden}`).expect(404);
    await as("tom").del(`/api/notes/${note.id}/tasks/${hidden}`).expect(404);
    expect((await as("max").get(`/api/tasks/${own}/notes`)).body).toEqual([
      { id: note.id, projectId, projectName: "Kunden-Onboarding", title: "Übergabe" },
    ]);
    expect((await as("anna").get(`/api/tasks/${own}/notes`)).body).toHaveLength(2);
    await as("tom").del(`/api/notes/${note.id}/tasks/${own}`).expect(200);
    expect((await as("max").get(`/api/tasks/${own}/notes`)).body).toEqual([]);
  });

  it("name at most fifty tasks", async () => {
    const note = await newNote("Viele");
    const { columnId } = await t.prisma.task.findUniqueOrThrow({
      where: { id: await newTask("Vorlage") },
    });
    const tasks = await t.prisma.task.createManyAndReturn({
      data: Array.from({ length: TASKS_PER_NOTE + 1 }, (_, position) => ({
        projectId,
        columnId,
        title: `Aufgabe ${position}`,
        position: position + 10,
      })),
      select: { id: true },
    });
    const [last, ...rest] = tasks.map((task) => task.id);
    await t.prisma.noteTask.createMany({
      data: rest.map((taskId) => ({ noteId: note.id, taskId })),
    });
    const more = await as("anna").put(`/api/notes/${note.id}/tasks/${last ?? ""}`);
    expect(more.status).toBe(409);
    expect(more.body.code).toBe("TOO_MANY_LINKS");
  });

  it("lie in the trash for thirty days, come back with their links, then go for good", async () => {
    const note = await newNote("Weg damit", "Text");
    const taskId = await newTask("Router");
    await as("anna").put(`/api/notes/${note.id}/tasks/${taskId}`).expect(200);
    await as("tom").del(`/api/notes/${note.id}`).expect(204);
    await as("anna").get(`/api/notes/${note.id}`).expect(404);
    expect((await as("anna").get(`/api/projects/${projectId}/notes`)).body).toEqual([]);
    expect((await as("anna").get(`/api/tasks/${taskId}/notes`)).body).toEqual([]);
    expect((await as("tom").get(`/api/projects/${projectId}/notes/trash`)).body).toEqual([
      expect.objectContaining({ id: note.id, title: "Weg damit" }),
    ]);
    const back = await as("tom").post(`/api/notes/${note.id}/restore`).expect(200);
    expect(back.body.tasks).toHaveLength(1);

    await as("tom").del(`/api/notes/${note.id}`).expect(204);
    const trash = t.app.get(TrashService);
    const later = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    expect(await trash.purgeExpiredNotes(later(29))).toBe(0);
    expect(await trash.purgeExpiredNotes(later(31))).toBe(1);
    await as("tom").post(`/api/notes/${note.id}/restore`).expect(404);
  });

  it("are read only in an archived project", async () => {
    const note = await newNote("Ablage", "Text");
    await as("anna").post(`/api/projects/${projectId}/archive`).expect(200);
    await as("max").get(`/api/notes/${note.id}`).expect(200);
    const answer = await as("tom").patch(`/api/notes/${note.id}`, { version: 1, title: "x" });
    expect(answer.body.code).toBe("PROJECT_ARCHIVED");
  });

  it("are found by title and text, only for who reads the project", async () => {
    await newNote("Serverraum", "Der Schlüssel liegt bei der Leitung im zweiten Stock.");
    await newNote("Schlüssel", "");
    const find = async (who: Who, q: string) =>
      (
        await as(who)
          .get(`/api/search?q=${encodeURIComponent(q)}`)
          .expect(200)
      ).body.notes;
    const hits = await find("max", "schlüssel");
    expect(hits.map((hit: { title: string }) => hit.title)).toEqual(["Schlüssel", "Serverraum"]);
    expect(hits[0].snippet).toBeNull();
    expect(hits[1].snippet).toContain("\ue000Schlüssel\ue001");
    expect(await find("max", "serverraum leitung")).toHaveLength(1);
    expect(await find("max", "serverraum drucker")).toEqual([]);
    expect(await find("fremd", "schlüssel")).toEqual([]);
  });

  it("go along with a copy of the project and into the export", async () => {
    const note = await newNote("Übergabe", "Text der Notiz");
    const taskId = await newTask("Router");
    await as("anna").put(`/api/notes/${note.id}/tasks/${taskId}`).expect(200);
    const copy = await as("anna")
      .post(`/api/projects/${projectId}/copy`, { name: "Kopie", people: false, dueDates: false })
      .expect(201);
    const list = (await as("anna").get(`/api/projects/${copy.body.id}/notes`)).body;
    expect(list).toHaveLength(1);
    const copied = (await as("anna").get(`/api/notes/${list[0].id}`)).body;
    expect(copied).toMatchObject({ title: "Übergabe", body: "Text der Notiz", tasks: [] });
    const file = await as("anna").get(`/api/projects/${projectId}/export?format=json`).expect(200);
    const exported = JSON.parse(file.text) as { projects: { notes: unknown[] }[] };
    expect(exported.projects[0]?.notes).toEqual([
      expect.objectContaining({ title: "Übergabe", body: "Text der Notiz", tasks: [taskId] }),
    ]);
  });
});

describe("excerptOf", () => {
  it("reads Markdown as one plain line and cuts it", () => {
    expect(excerptOf("## Kopf\n1. eins\n> *zwei*\n`drei`")).toBe("Kopf eins zwei drei");
    expect(excerptOf("wort ".repeat(60))).toHaveLength(161);
  });
});

import type { ExportFile } from "@hakerl/shared";
import supertest from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CSV_HEADERS } from "../src/export/export.service.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Export (F1, spec 4.7): per project and in all, as CSV and JSON. An export holds
// what the user can read, never more (spec 4.1).
// Cast: Max owns the private project "Kunden-Onboarding" that Lea reads; Anna, the admin,
// owns the team project "Intern"; Fremde Person owns a private project nobody else sees.

let t: TestApp;
let admin: string;
let member: string;
let reader: string;
let stranger: string;
let memberId: string;
let readerId: string;
let own: string;
let team: string;
let foreign: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  readerId = (await t.createUser({ email: "lea@example.com", name: "Lea Winter" })).id;
  await t.createUser({ email: "fremd@example.com", name: "Fremde Person" });
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  reader = await t.login("lea@example.com");
  stranger = await t.login("fremd@example.com");
  const create = async (cookie: string, name: string, visibility: "PRIVATE" | "TEAM") =>
    (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", cookie)
          .send({ name, visibility })
          .expect(201)
      ).body as { id: string }
    ).id;
  own = await create(member, "Kunden-Onboarding", "PRIVATE");
  team = await create(admin, "Intern", "TEAM");
  foreign = await create(stranger, "Geheimes Projekt", "PRIVATE");
  await put(t.app, `/api/projects/${own}/shares`)
    .set("Cookie", member)
    .send({ users: [{ userId: readerId, role: "READ" }] })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

async function task(cookie: string, projectId: string, body: object): Promise<string> {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookie)
    .send(body)
    .expect(201);
  return (response.body as { id: string }).id;
}
/** Reads an export as text, whatever its form. */
const download = (cookie: string, path: string) =>
  get(t.app, path)
    .set("Cookie", cookie)
    .buffer(true)
    .parse((response, done) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        done(null, Buffer.concat(chunks).toString("utf8"));
      });
    });
const json = async (cookie: string, path: string) =>
  JSON.parse((await download(cookie, path).expect(200)).body as string) as ExportFile;
/** The lines of a CSV export as cells; good enough for cells without line breaks. */
const table = (text: string) =>
  text
    .replace(/^\uFEFF/, "")
    .split("\r\n")
    .filter((line) => line !== "")
    .map((line) => line.split(";"));

describe("export of a project (F1)", () => {
  it("writes one line per task, with the words of the interface, for a spreadsheet", async () => {
    const id = await task(member, own, {
      title: "Router tauschen",
      description: "Der alte Router fällt aus.",
      due: { date: "2026-12-01", time: "14:30" },
      priority: "HIGH",
      starred: true,
      assigneeIds: [memberId, readerId],
    });
    await post(t.app, `/api/tasks/${id}/subtasks`)
      .set("Cookie", member)
      .send({ title: "Sicherung anlegen", minutes: 20 })
      .expect(201);
    await post(t.app, `/api/tasks/${id}/comments`)
      .set("Cookie", member)
      .send({ body: "Termin ist bestätigt." })
      .expect(201);
    await task(member, own, { title: "Angebot schreiben" });

    const response = await download(member, `/api/projects/${own}/export?format=csv`).expect(200);
    expect(response.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="hakerl-kunden-onboarding-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    const text = response.body as string;
    // Excel reads the byte order mark as "this is UTF-8".
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const [header, first, second, ...rest] = table(text);
    expect(header).toEqual([...CSV_HEADERS.de]);
    expect(rest).toEqual([]);
    const cell = (row: string[] | undefined, name: (typeof CSV_HEADERS.de)[number]) =>
      row?.[CSV_HEADERS.de.indexOf(name)];
    expect(cell(first, "Projekt")).toBe("Kunden-Onboarding");
    expect(cell(first, "Art")).toBe("Projekt");
    expect(cell(first, "Spalte")).toBe("Offen");
    expect(cell(first, "Titel")).toBe("Router tauschen");
    expect(cell(first, "Erledigt")).toBe("nein");
    // Date and time as the clocks of the user (Vienna) show them.
    expect(cell(first, "Fällig am")).toBe("2026-12-01");
    expect(cell(first, "Uhrzeit")).toBe("14:30");
    expect(cell(first, "Priorität")).toBe("hoch");
    expect(cell(first, "Wichtig")).toBe("ja");
    expect(cell(first, "Zuständig")).toBe("Lea Winter, Max Steiner");
    expect(cell(first, "Unteraufgaben")).toBe("1");
    expect(cell(first, "davon erledigt")).toBe("0");
    // The minutes of an item go along (K11).
    expect(cell(first, "Unteraufgaben (Text)")).toBe("[ ] Sicherung anlegen (20 Min.)");
    expect(cell(first, "Kommentare")).toBe("1");
    expect(cell(first, "Wiederholung")).toBe("nein");
    expect(cell(first, "Erstellt von")).toBe("Max Steiner");
    expect(cell(first, "Erstellt am")).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(cell(second, "Titel")).toBe("Angebot schreiben");
    expect(cell(second, "Fällig am")).toBe("");
    expect(cell(second, "Priorität")).toBe("keine");
  });

  it("keeps text that looks like a formula, or holds the list sign, from breaking the table", async () => {
    await task(member, own, {
      title: '=HYPERLINK("http://example.com";"Klick")',
      description: "Zeile 1\nZeile 2; mit Strichpunkt",
    });
    const text = (await download(member, `/api/projects/${own}/export?format=csv`).expect(200))
      .body as string;
    expect(text).toContain(`"'=HYPERLINK(""http://example.com"";""Klick"")"`);
    expect(text).toContain('"Zeile 1\nZeile 2; mit Strichpunkt"');
  });

  it("holds everything of the tasks as JSON: checklist, comments, files by name", async () => {
    const id = await task(member, own, { title: "Router tauschen", due: { date: "2026-12-01" } });
    await post(t.app, `/api/tasks/${id}/subtasks`)
      .set("Cookie", member)
      .send({ title: "Sicherung anlegen" })
      .expect(201);
    await post(t.app, `/api/tasks/${id}/comments`)
      .set("Cookie", member)
      .send({ body: "Termin ist bestätigt." })
      .expect(201);
    await post(t.app, `/api/tasks/${id}/links`)
      .set("Cookie", member)
      .send({ url: "https://example.com/handbuch" })
      .expect(201);
    const column = await t.prisma.column.findFirstOrThrow({ where: { projectId: own } });
    // A file: only its name and size go along, never where it lies on the disk.
    await t.prisma.attachment.create({
      data: {
        taskId: id,
        kind: "FILE",
        name: "Plan.pdf",
        storageKey: "GEHEIMER-SPEICHERNAME",
        contentType: "application/pdf",
        size: 1234,
        creatorId: memberId,
      },
    });
    // In the archive: part of the export. In the trash: not.
    await t.prisma.task.create({
      data: {
        projectId: own,
        columnId: column.id,
        title: "Im Archiv",
        position: 5,
        creatorId: memberId,
        done: true,
        archivedAt: new Date(),
      },
    });
    await t.prisma.task.create({
      data: {
        projectId: own,
        columnId: column.id,
        title: "Im Papierkorb",
        position: 6,
        creatorId: memberId,
        deletedAt: new Date(),
      },
    });

    const response = await download(member, `/api/projects/${own}/export?format=json`).expect(200);
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(response.headers["content-disposition"]).toMatch(/kunden-onboarding-.*\.json"$/);
    const file = JSON.parse(response.body as string) as ExportFile;
    expect(file).toMatchObject({
      version: 1,
      exportedBy: { id: memberId, name: "Max Steiner" },
      projects: [
        {
          id: own,
          name: "Kunden-Onboarding",
          kind: "PROJECT",
          visibility: "PRIVATE",
          owner: { id: memberId },
          columns: [
            { name: "Offen", done: false },
            { name: "In Arbeit", done: false },
            { name: "Erledigt", done: true },
          ],
        },
      ],
    });
    const tasks = file.projects[0]?.tasks ?? [];
    expect(tasks.map((entry) => entry.title)).toEqual(["Router tauschen", "Im Archiv"]);
    expect(tasks[0]).toMatchObject({
      id,
      column: "Offen",
      done: false,
      dueDate: "2026-12-01",
      dueAt: null,
      priority: "NONE",
      creator: "Max Steiner",
      subtasks: [{ title: "Sicherung anlegen", done: false, minutes: null }],
      comments: [{ author: "Max Steiner", body: "Termin ist bestätigt.", editedAt: null }],
      attachments: [
        { kind: "LINK", url: "https://example.com/handbuch", size: null },
        { kind: "FILE", name: "Plan.pdf", url: null, size: 1234 },
      ],
      archivedAt: null,
    });
    expect(tasks[1]?.archivedAt).not.toBeNull();
    expect(response.body as string).not.toContain("GEHEIMER-SPEICHERNAME");
    expect(response.body as string).not.toContain("passwordHash");
  });

  it("is for everybody who can read the project, and for nobody else", async () => {
    await task(member, own, { title: "Router tauschen" });
    // A reader exports what they read.
    const read = await json(reader, `/api/projects/${own}/export?format=json`);
    expect(read.projects[0]?.tasks.map((entry) => entry.title)).toEqual(["Router tauschen"]);
    expect(read.exportedBy.name).toBe("Lea Winter");
    // No access reads like "does not exist", also for the admin.
    for (const cookie of [stranger, admin]) {
      for (const format of ["csv", "json"]) {
        const response = await get(t.app, `/api/projects/${own}/export?format=${format}`)
          .set("Cookie", cookie)
          .expect(404);
        expect(JSON.stringify(response.body)).not.toContain("Kunden-Onboarding");
      }
    }
    await get(t.app, `/api/projects/${own}/export?format=csv`).expect(401);
    await supertest(t.app.getHttpServer()).get("/api/export?format=json").expect(401);
    for (const format of ["", "xlsx", "CSV"]) {
      await get(t.app, `/api/projects/${own}/export?format=${format}`)
        .set("Cookie", member)
        .expect(400);
    }
    await get(t.app, `/api/projects/${own}/export`).set("Cookie", member).expect(400);
    await get(t.app, "/api/projects/keine-id/export?format=csv").set("Cookie", member).expect(400);
  });
});

describe("export of everything (F1)", () => {
  it("holds what the user can read: own lists, shared and team projects, the archive", async () => {
    const inbox = (
      (await get(t.app, "/api/inbox").set("Cookie", reader).expect(200)).body as { id: string }
    ).id;
    await task(reader, inbox, { title: "Leas Notiz" });
    await task(member, own, { title: "Router tauschen" });
    await task(admin, team, { title: "Firewall prüfen" });
    await task(stranger, foreign, { title: "STRENG GEHEIM" });
    // An archived project stays readable, so it stays in the export.
    const old = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", reader)
          .send({ name: "Abgeschlossen", visibility: "PRIVATE" })
          .expect(201)
      ).body as { id: string }
    ).id;
    await task(reader, old, { title: "Längst erledigt" });
    await post(t.app, `/api/projects/${old}/archive`).set("Cookie", reader).expect(200);

    const file = await json(reader, "/api/export?format=json");
    expect(file.projects.map((project) => [project.name, project.kind])).toEqual([
      ["Meine Aufgaben", "INBOX"],
      ["Abgeschlossen", "PROJECT"],
      ["Intern", "PROJECT"],
      ["Kunden-Onboarding", "PROJECT"],
    ]);
    expect(file.projects.find((project) => project.name === "Abgeschlossen")?.archivedAt).not.toBe(
      null,
    );
    const titles = file.projects.flatMap((project) => project.tasks.map((entry) => entry.title));
    expect(titles.sort()).toEqual([
      "Firewall prüfen",
      "Leas Notiz",
      "Längst erledigt",
      "Router tauschen",
    ]);

    // The same as a table; nothing of a project without access in either form.
    const response = await download(reader, "/api/export?format=csv").expect(200);
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="hakerl-export-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const rows = table(response.body as string);
    expect(rows).toHaveLength(5);
    expect(rows.slice(1).map((row) => row[0])).toEqual([
      "Meine Aufgaben",
      "Abgeschlossen",
      "Intern",
      "Kunden-Onboarding",
    ]);
    expect(rows[1]?.[1]).toBe("Meine Aufgaben");
    for (const text of [response.body as string, JSON.stringify(file)]) {
      expect(text).not.toContain("STRENG GEHEIM");
      expect(text).not.toContain("Geheimes Projekt");
    }
    // Everybody gets their own: the stranger has their project and the team's, not Max's
    // (and no inbox yet: it is made when it is first opened).
    const theirs = await json(stranger, "/api/export?format=json");
    expect(theirs.projects.map((project) => project.name).sort()).toEqual([
      "Geheimes Projekt",
      "Intern",
    ]);
  });

  it("names the parent of a subproject only when it is in the export too (C9)", async () => {
    // Max puts a project of his own under "Kunden-Onboarding", which Lea may read.
    const website = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", member)
          .send({ name: "Website", visibility: "PRIVATE" })
          .expect(201)
      ).body as { id: string }
    ).id;
    await patch(t.app, `/api/projects/${website}`)
      .set("Cookie", member)
      .send({ parentId: own })
      .expect(200);
    const everything = await json(member, "/api/export?format=json");
    expect(everything.projects.find((entry) => entry.id === website)?.parentId).toBe(own);
    // Exported alone, the project names no parent: the export does not hold it.
    const alone = await json(member, `/api/projects/${website}/export?format=json`);
    expect(alone.projects[0]?.parentId).toBeNull();
    // Lea cannot see the subproject; her export holds neither it nor a trace of it.
    const leas = await json(reader, "/api/export?format=json");
    expect(JSON.stringify(leas)).not.toContain(website);
  });

  it("follows the access of the moment: a project that was taken away is gone", async () => {
    await task(member, own, { title: "Router tauschen" });
    await put(t.app, `/api/projects/${own}/shares`)
      .set("Cookie", member)
      .send({ users: [] })
      .expect(200);
    const file = await json(reader, "/api/export?format=json");
    expect(file.projects.map((project) => project.name)).not.toContain("Kunden-Onboarding");
    await patch(t.app, `/api/projects/${team}`)
      .set("Cookie", admin)
      .send({ visibility: "PRIVATE" })
      .expect(200);
    // Nothing is left: an export without projects is an empty one, not an error.
    expect((await json(reader, "/api/export?format=json")).projects).toEqual([]);
    const empty = (await download(reader, "/api/export?format=csv").expect(200)).body as string;
    expect(table(empty)).toEqual([[...CSV_HEADERS.de]]);
  });
});

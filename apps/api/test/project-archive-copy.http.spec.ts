import type {
  BoardInfo,
  FolderInfo,
  ProjectDetails,
  ProjectInfo,
  SearchResult,
  TaskDetails,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RemindersService } from "../src/reminders/reminders.service.js";
import { createTestApp, del, get, oneColumn, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Archiving and copying a project (C5).
// Cast: Anna owns a private project that Max reads and Tom edits; Fremd has no access; Chef is
// the admin and has no access either (spec 4.1).

let t: TestApp;
let reminders: RemindersService;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
const columns = {} as Record<"open" | "work", string>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});

beforeAll(async () => {
  t = await createTestApp();
  reminders = t.app.get(RemindersService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await as("anna")
    .post("/api/projects", { name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await oneColumn(t, projectId);
  await as("anna")
    .put(`/api/projects/${projectId}/shares`, {
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  columns.open = (await board("anna", projectId)).columns[0]?.id ?? "";
  await as("anna").patch(`/api/columns/${columns.open}`, { name: "Offen" }).expect(200);
  const all = (
    await as("anna").post(`/api/projects/${projectId}/columns`, { name: "In Arbeit" }).expect(201)
  ).body as { id: string; name: string }[];
  columns.work = all.find((column) => column.name === "In Arbeit")?.id ?? "";
});

afterAll(async () => {
  await t.close();
});

async function board(who: Who, id: string): Promise<BoardInfo> {
  return (await as(who).get(`/api/projects/${id}/board`).expect(200)).body as BoardInfo;
}
async function task(title: string, extra: object = {}, column: "open" | "work" = "open") {
  const created = await as("anna")
    .post(`/api/projects/${projectId}/tasks`, { title, columnId: columns[column] })
    .expect(201);
  const id = created.body.id as string;
  if (Object.keys(extra).length > 0) await as("anna").patch(`/api/tasks/${id}`, extra).expect(200);
  return id;
}
const details = async (who: Who, id: string) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;
const listed = async (who: Who, query = "") =>
  ((await as(who).get(`/api/projects${query}`).expect(200)).body as ProjectInfo[]).map(
    (project) => project.name,
  );
const archive = (who: Who, id = projectId) => as(who).post(`/api/projects/${id}/archive`);
const restore = (who: Who, id = projectId) => as(who).post(`/api/projects/${id}/restore`);
const copy = (who: Who, body: object, id = projectId) =>
  as(who).post(`/api/projects/${id}/copy`, body);

describe("archiving a project (C5)", () => {
  it("is the owner's decision, and so is bringing it back", async () => {
    await archive("tom").expect(403);
    await archive("max").expect(403);
    await archive("fremd").expect(404);
    await archive("chef").expect(404);
    await post(t.app, `/api/projects/${projectId}/archive`).expect(401);
    await archive("anna", "keine-id").expect(400);
    await archive("anna", "018f0000-0000-7000-8000-00000000dead").expect(404);
    expect(await listed("anna")).toEqual(["Kunden-Onboarding"]);

    const archived = (await archive("anna").expect(200)).body as ProjectDetails;
    expect(archived.archivedAt).toEqual(expect.any(String));
    // Everybody reads only from now on, the owner too.
    expect(archived.role).toBe("READ");
    // Archiving twice keeps the first moment.
    const again = (await archive("anna").expect(200)).body as ProjectDetails;
    expect(again.archivedAt).toBe(archived.archivedAt);

    await restore("tom").expect(403);
    await restore("max").expect(403);
    await restore("fremd").expect(404);
    await restore("chef").expect(404);
    await post(t.app, `/api/projects/${projectId}/restore`).expect(401);
    const back = (await restore("anna").expect(200)).body as ProjectDetails;
    expect(back).toMatchObject({ archivedAt: null, role: "OWNER" });
    expect(back.shares).toHaveLength(2);
  });

  it("leaves the list of projects and stands in the list of archived ones", async () => {
    await as("anna").post("/api/projects", { name: "Anderes", visibility: "PRIVATE" }).expect(201);
    await archive("anna").expect(200);
    expect(await listed("anna")).toEqual(["Anderes"]);
    expect(await listed("anna", "?archived=true")).toEqual(["Kunden-Onboarding"]);
    // The same for everybody with access; others never see it.
    expect(await listed("tom")).toEqual([]);
    expect(await listed("tom", "?archived=true")).toEqual(["Kunden-Onboarding"]);
    expect(await listed("max", "?archived=true")).toEqual(["Kunden-Onboarding"]);
    expect(await listed("fremd", "?archived=true")).toEqual([]);
    expect(await listed("chef", "?archived=true")).toEqual([]);
    await get(t.app, "/api/projects?archived=true").expect(401);

    await restore("anna").expect(200);
    expect(await listed("anna")).toEqual(["Anderes", "Kunden-Onboarding"]);
    expect(await listed("anna", "?archived=true")).toEqual([]);
  });

  it("can only be read while archived: every change is refused, also for the owner", async () => {
    const id = await task("Firewall-Regelwerk prüfen");
    const comment = await as("tom")
      .post(`/api/tasks/${id}/comments`, { body: "Notiz" })
      .expect(201);
    await as("tom").post(`/api/tasks/${id}/subtasks`, { title: "Punkt" }).expect(201);
    const item = (await details("tom", id)).subtasks[0]?.id ?? "";
    const other = await as("anna")
      .post("/api/projects", { name: "Anderes", visibility: "PRIVATE" })
      .expect(201);
    const elsewhere = (
      await as("anna")
        .post(`/api/projects/${other.body.id}/tasks`, { title: "Woanders" })
        .expect(201)
    ).body.id as string;
    await archive("anna").expect(200);

    // Reading works as before, with the role "Nur lesen" for everybody.
    for (const who of ["anna", "tom", "max"] as const) {
      const project = (await as(who).get(`/api/projects/${projectId}`).expect(200)).body;
      expect(project).toMatchObject({ role: "READ", archivedAt: expect.any(String) });
      expect((await board(who, projectId)).tasks.map((entry) => entry.title)).toEqual([
        "Firewall-Regelwerk prüfen",
      ]);
      expect(await details(who, id)).toMatchObject({ role: "READ", projectArchived: true });
      await as(who).get(`/api/tasks/${id}/comments`).expect(200);
    }
    await as("fremd").get(`/api/projects/${projectId}`).expect(404);
    await as("fremd").get(`/api/tasks/${id}`).expect(404);

    // Who could change the project otherwise is told why not; a reader is simply not allowed.
    const refused = async (request: PromiseLike<{ status: number; body: { code?: string } }>) => {
      const answer = await request;
      expect([answer.status, answer.body.code]).toEqual([409, "PROJECT_ARCHIVED"]);
    };
    for (const who of ["anna", "tom"] as const) {
      await refused(as(who).post(`/api/projects/${projectId}/tasks`, { title: "Neu" }));
      await refused(as(who).patch(`/api/tasks/${id}`, { title: "Anders" }));
      await refused(as(who).patch(`/api/tasks/${id}`, { done: true }));
      await refused(as(who).patch(`/api/tasks/${id}`, { columnId: columns.work }));
      await refused(as(who).del(`/api/tasks/${id}`));
      await refused(as(who).post(`/api/tasks/${id}/subtasks`, { title: "Noch einer" }));
      await refused(as(who).patch(`/api/subtasks/${item}`, { done: true }));
      await refused(as(who).post(`/api/tasks/${id}/comments`, { body: "Nachtrag" }));
      await refused(as(who).post(`/api/tasks/${id}/links`, { url: "https://example.com" }));
      await refused(as(who).post(`/api/projects/${projectId}/columns`, { name: "Neu" }));
      await refused(as(who).patch(`/api/columns/${columns.work}`, { name: "Anders" }));
      await refused(as(who).patch(`/api/projects/${projectId}`, { name: "Anders" }));
      await refused(as(who).post(`/api/projects/${projectId}/archive-done`));
      await refused(as(who).get(`/api/projects/${projectId}/trash`));
      await refused(
        as(who).post(`/api/tasks/${id}/reminders`, {
          kind: "ABSOLUTE",
          at: { date: "2031-01-01", time: "09:00" },
        }),
      );
    }
    await refused(as("tom").patch(`/api/comments/${comment.body.id}`, { body: "Anders" }));
    await refused(as("tom").del(`/api/comments/${comment.body.id}`));
    // What only the owner decides: refused for the owner with the reason, for others as ever.
    await refused(as("anna").put(`/api/projects/${projectId}/shares`, { users: [], teams: [] }));
    await refused(as("anna").patch(`/api/projects/${projectId}`, { visibility: "TEAM" }));
    await refused(as("anna").post(`/api/projects/${projectId}/owner`, { userId: ids.tom }));
    await as("tom").put(`/api/projects/${projectId}/shares`, { users: [], teams: [] }).expect(403);
    await as("max").patch(`/api/tasks/${id}`, { title: "Anders" }).expect(403);
    await as("max").post(`/api/projects/${projectId}/tasks`, { title: "Neu" }).expect(403);
    await as("fremd").patch(`/api/tasks/${id}`, { title: "Anders" }).expect(404);
    // Nothing moves into an archived project either.
    await refused(as("anna").patch(`/api/tasks/${elsewhere}`, { projectId }));

    expect(await details("anna", id)).toMatchObject({
      title: "Firewall-Regelwerk prüfen",
      done: false,
      columnId: columns.open,
      subtaskCount: 1,
      commentCount: 1,
    });

    // Restored, everything works as before.
    await restore("anna").expect(200);
    expect(await details("tom", id)).toMatchObject({ role: "EDIT", projectArchived: false });
    await as("tom").patch(`/api/tasks/${id}`, { title: "Anders" }).expect(200);
    await as("anna").put(`/api/projects/${projectId}/shares`, { users: [], teams: [] }).expect(200);
  });

  it("takes its tasks out of the views, the search, the counters and 'Mein Tag'", async () => {
    const id = await task("Zertifikat verlängern", {
      due: { date: "2020-01-01", time: null },
      starred: true,
      assigneeIds: [ids.tom],
    });
    await as("tom").post("/api/my-day", { taskId: id }).expect(200);
    const folder = (await as("tom").post("/api/folders", { name: "Kunden" }).expect(201))
      .body as FolderInfo[];
    await as("tom")
      .put(`/api/projects/${projectId}/folder`, { folderId: folder[0]?.id ?? "" })
      .expect(200);

    const seen = async () => {
      const titles = async (path: string) =>
        ((await as("tom").get(path).expect(200)).body as { title: string }[]).map((e) => e.title);
      const myDay = (await as("tom").get("/api/my-day").expect(200)).body as {
        tasks: { title: string }[];
        suggestions: { task: { title: string } }[];
      };
      const search = (await as("tom").get("/api/search?q=Zertifikat").expect(200))
        .body as SearchResult;
      const byName = (await as("tom").get("/api/search?q=Onboarding").expect(200))
        .body as SearchResult;
      const counts = (await as("tom").get("/api/views/counts").expect(200)).body as Record<
        string,
        number
      >;
      const folders = (await as("tom").get("/api/folders").expect(200)).body as FolderInfo[];
      return {
        planned: await titles("/api/views/planned"),
        important: await titles("/api/views/important"),
        assigned: await titles("/api/views/assigned"),
        overdue: await titles("/api/views/overdue"),
        myDay: myDay.tasks.length,
        suggested: myDay.suggestions.length,
        found: search.tasks.length,
        projectsFound: byName.projects.length,
        counts: [counts["planned"], counts["important"], counts["assigned"], counts["myDay"]],
        inFolder: folders[0]?.projectIds.length,
      };
    };
    const one = ["Zertifikat verlängern"];
    expect(await seen()).toEqual({
      planned: one,
      important: one,
      assigned: one,
      overdue: one,
      myDay: 1,
      suggested: 0,
      found: 1,
      projectsFound: 1,
      counts: [1, 1, 1, 1],
      inFolder: 1,
    });

    await archive("anna").expect(200);
    expect(await seen()).toEqual({
      planned: [],
      important: [],
      assigned: [],
      overdue: [],
      myDay: 0,
      suggested: 0,
      found: 0,
      projectsFound: 0,
      counts: [0, 0, 0, 0],
      inFolder: 0,
    });
    // Nothing from the archive goes onto today's list.
    await as("tom").post("/api/my-day", { taskId: id }).expect(404);

    // Back again, everything stands where it stood: the list of the day and the folder too.
    await restore("anna").expect(200);
    expect(await seen()).toMatchObject({ planned: one, myDay: 1, found: 1, inFolder: 1 });
  });

  it("lets waiting reminders run out without a notification", async () => {
    const id = await task("Lizenz prüfen");
    await as("tom")
      .post(`/api/tasks/${id}/reminders`, {
        kind: "ABSOLUTE",
        at: { date: "2031-01-15", time: "09:00" },
      })
      .expect(201);
    await archive("anna").expect(200);
    expect(await reminders.deliverDue(new Date("2031-02-01T12:00:00.000Z"))).toBe(0);
    // (Sharing the project told people about it; a reminder would be of another kind.)
    expect(await t.prisma.notification.count({ where: { type: "REMINDER" } })).toBe(0);
    expect(
      (await t.prisma.reminder.findMany({ select: { status: true } })).map((r) => r.status),
    ).toEqual(["EXPIRED"]);
  });

  it("does not archive an inbox", async () => {
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body as ProjectInfo;
    const answer = await archive("anna", inbox.id).expect(400);
    expect(answer.body).toMatchObject({ code: "INBOX_FIXED" });
    const copied = await copy("anna", { name: "Kopie" }, inbox.id).expect(400);
    expect(copied.body).toMatchObject({ code: "INBOX_FIXED" });
  });
});

describe("copying a project (C5)", () => {
  const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };

  /** Fills the project: tasks with all their parts, one done, one archived, one in the trash. */
  async function fill() {
    const label = await as("anna").post("/api/labels", { name: "Netzwerk", color: "blau" });
    const acme = await as("chef").post("/api/customers", { name: "ACME", code: "ACME" });
    const zeller = await as("chef").post("/api/customers", { name: "Zeller", code: "ZEL" });
    await as("anna").patch(`/api/projects/${projectId}`, { customerId: acme.body.id }).expect(200);
    const firewall = await task("Firewall-Regelwerk prüfen", {
      description: "**Bis Freitag**",
      priority: "HIGH",
      starred: true,
      labelIds: [label.body.id],
      assigneeIds: [ids.tom, ids.max],
      due: { date: "2026-11-30", time: "09:30" },
      recurrence: weekly,
      customerId: zeller.body.id,
    });
    for (const title of ["Regeln exportieren", "Regeln prüfen"]) {
      await as("anna")
        .post(`/api/tasks/${firewall}/subtasks`, {
          title,
          minutes: title === "Regeln prüfen" ? 30 : null,
        })
        .expect(201);
    }
    const first = (await details("anna", firewall)).subtasks[0];
    await as("anna")
      .patch(`/api/subtasks/${first?.id ?? ""}`, { done: true })
      .expect(200);
    await as("tom").post(`/api/tasks/${firewall}/comments`, { body: "Schon begonnen" }).expect(201);
    await as("tom")
      .post(`/api/tasks/${firewall}/links`, { url: "https://example.com/regeln" })
      .expect(201);
    await as("anna")
      .post(`/api/tasks/${firewall}/reminders`, {
        kind: "ABSOLUTE",
        at: { date: "2031-01-15", time: "09:00" },
      })
      .expect(201);

    await task("Zugang anlegen", { done: true });
    await task("Switch tauschen", {}, "work");
    const aside = await task("Abgelegt", { done: true });
    await as("anna").patch(`/api/tasks/${aside}`, { archived: true }).expect(200);
    const gone = await task("Gelöscht");
    await as("anna").del(`/api/tasks/${gone}`).expect(204);
    return {
      label: label.body.id as string,
      acme: acme.body.id as string,
      zeller: zeller.body.id as string,
    };
  }
  /** Titles per column of a project, in the order of the board. */
  async function titles(who: Who, id: string) {
    const all = await board(who, id);
    return Object.fromEntries(
      all.columns.map((column) => [
        column.name,
        all.tasks
          .filter((entry) => entry.columnId === column.id)
          .sort((a, b) => a.position - b.position)
          .map((entry) => entry.title),
      ]),
    );
  }
  const find = async (who: Who, id: string, title: string) => {
    const entry = (await board(who, id)).tasks.find((candidate) => candidate.title === title);
    return details(who, entry?.id ?? "");
  };

  it("takes columns and tasks along; every task starts open, without dates and people", async () => {
    await fill();
    const created = await copy("anna", { name: "  Onboarding Vorlage  " }).expect(201);
    const copied = created.body as ProjectInfo;
    expect(copied).toMatchObject({
      name: "Onboarding Vorlage",
      kind: "PROJECT",
      visibility: "PRIVATE",
      role: "OWNER",
      archivedAt: null,
      owner: { id: ids.anna },
      customer: { code: "ACME" },
    });
    expect(copied.id).not.toBe(projectId);
    // Private and unshared: nobody else gets to see it.
    const project = (await as("anna").get(`/api/projects/${copied.id}`).expect(200))
      .body as ProjectDetails;
    expect(project.shares).toEqual([]);
    await as("tom").get(`/api/projects/${copied.id}`).expect(404);

    // The archived and the deleted task stay behind.
    expect(await titles("anna", copied.id)).toEqual({
      Offen: ["Firewall-Regelwerk prüfen", "Zugang anlegen"],
      "In Arbeit": ["Switch tauschen"],
    });
    const firewall = await find("anna", copied.id, "Firewall-Regelwerk prüfen");
    expect(firewall).toMatchObject({
      description: "**Bis Freitag**",
      priority: "HIGH",
      labels: [{ name: "Netzwerk" }],
      customer: { code: "ZEL" },
      customerInherited: false,
      // Left behind or reset.
      done: false,
      starred: false,
      dueDate: null,
      dueAt: null,
      recurrence: null,
      assignees: [],
      commentCount: 0,
      attachmentCount: 0,
      creator: { id: ids.anna },
    });
    // The minutes go along (K11).
    expect(firewall.subtasks.map((item) => [item.title, item.done, item.minutes])).toEqual([
      ["Regeln exportieren", false, null],
      ["Regeln prüfen", false, 30],
    ]);
    expect((await as("anna").get(`/api/tasks/${firewall.id}/reminders`).expect(200)).body).toEqual(
      [],
    );
    expect(await find("anna", copied.id, "Zugang anlegen")).toMatchObject({ done: false });

    // The original is untouched.
    expect(await titles("anna", projectId)).toEqual({
      Offen: ["Firewall-Regelwerk prüfen", "Zugang anlegen"],
      "In Arbeit": ["Switch tauschen"],
    });
    expect(await find("anna", projectId, "Firewall-Regelwerk prüfen")).toMatchObject({
      starred: true,
      commentCount: 1,
      subtaskDoneCount: 1,
    });
  });

  it("takes due dates and repetitions along on request", async () => {
    await fill();
    const original = await find("anna", projectId, "Firewall-Regelwerk prüfen");
    const copied = (await copy("anna", { name: "Mit Terminen", dueDates: true }).expect(201))
      .body as ProjectInfo;
    const firewall = await find("anna", copied.id, "Firewall-Regelwerk prüfen");
    expect(firewall).toMatchObject({
      dueDate: "2026-11-30",
      dueAt: original.dueAt,
      recurrence: weekly,
      recurring: true,
      assignees: [],
    });
    expect(firewall.dueAt).toEqual(expect.any(String));
    expect(await find("anna", copied.id, "Switch tauschen")).toMatchObject({
      dueDate: null,
      recurrence: null,
    });
  });

  it("takes visibility, shares and responsible people along on request", async () => {
    await fill();
    // Tom copies: he owns the copy, Anna keeps "Bearbeiten", Max "Nur lesen".
    const copied = (await copy("tom", { name: "Mit Leuten", people: true }).expect(201))
      .body as ProjectInfo;
    expect(copied).toMatchObject({ owner: { id: ids.tom }, role: "OWNER", visibility: "PRIVATE" });
    const project = (await as("tom").get(`/api/projects/${copied.id}`).expect(200))
      .body as ProjectDetails;
    expect(project.shares.map((share) => [share.id, share.role]).sort()).toEqual(
      [
        [ids.anna, "EDIT"],
        [ids.max, "READ"],
      ].sort(),
    );
    expect((await as("anna").get(`/api/projects/${copied.id}`).expect(200)).body.role).toBe("EDIT");
    expect((await as("max").get(`/api/projects/${copied.id}`).expect(200)).body.role).toBe("READ");
    await as("fremd").get(`/api/projects/${copied.id}`).expect(404);
    const firewall = await find("tom", copied.id, "Firewall-Regelwerk prüfen");
    expect(firewall.assignees.map((person) => person.id).sort()).toEqual([ids.tom, ids.max].sort());
    expect(firewall.creator?.id).toBe(ids.tom);
  });

  it("keeps team visibility and leaves out responsible people without access", async () => {
    await as("anna")
      .patch(`/api/projects/${projectId}`, { visibility: "TEAM", defaultRole: "READ" })
      .expect(200);
    const id = await task("Für alle", { assigneeIds: [ids.tom, ids.fremd] });
    // Fremd is blocked meanwhile: nobody is made responsible who cannot sign in.
    await t.prisma.user.update({ where: { id: ids.fremd }, data: { disabledAt: new Date() } });
    const copied = (await copy("max", { name: "Team-Kopie", people: true }).expect(201))
      .body as ProjectInfo;
    expect(copied).toMatchObject({
      visibility: "TEAM",
      defaultRole: "READ",
      owner: { id: ids.max },
    });
    const task2 = await find("max", copied.id, "Für alle");
    expect(task2.assignees.map((person) => person.id)).toEqual([ids.tom]);
    expect(id).toBeTruthy();
  });

  it("is allowed to everybody who can read the project, and to nobody else", async () => {
    await task("Eine Aufgabe");
    const byReader = (await copy("max", { name: "Kopie von Max" }).expect(201)).body as ProjectInfo;
    expect(byReader).toMatchObject({ owner: { id: ids.max }, role: "OWNER" });
    // The copy is Max's own: Anna does not see it.
    await as("anna").get(`/api/projects/${byReader.id}`).expect(404);
    expect(await listed("max")).toEqual(["Kopie von Max", "Kunden-Onboarding"]);

    await copy("fremd", { name: "Kopie" }).expect(404);
    await copy("chef", { name: "Kopie" }).expect(404);
    await post(t.app, `/api/projects/${projectId}/copy`).send({ name: "Kopie" }).expect(401);
    await copy("anna", { name: "Kopie" }, "018f0000-0000-7000-8000-00000000dead").expect(404);
    await copy("anna", { name: "   " }).expect(400);
    await copy("anna", {}).expect(400);
    await copy("anna", { name: "Kopie", ownerId: ids.tom }).expect(400);
    await copy("anna", { name: "x".repeat(121) }).expect(400);
    expect(await listed("anna")).toEqual(["Kunden-Onboarding"]);
  });

  it("copies an archived project into an active one: the way to keep a template", async () => {
    await task("Schritt 1");
    await archive("anna").expect(200);
    const copied = (await copy("tom", { name: "Aus Vorlage" }).expect(201)).body as ProjectInfo;
    expect(copied).toMatchObject({ archivedAt: null, role: "OWNER" });
    expect(await titles("tom", copied.id)).toEqual({ Offen: ["Schritt 1"], "In Arbeit": [] });
    await as("tom").post(`/api/projects/${copied.id}/tasks`, { title: "Schritt 2" }).expect(201);
    expect(await listed("tom")).toEqual(["Aus Vorlage"]);
  });

  it("copies a list as a list", async () => {
    const list = await as("anna")
      .post("/api/projects", { name: "Einkauf", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    await as("anna").post(`/api/projects/${list.body.id}/tasks`, { title: "Kabel" }).expect(201);
    const copied = (await copy("anna", { name: "Einkauf 2" }, list.body.id).expect(201))
      .body as ProjectInfo;
    expect(copied.kind).toBe("LIST");
    expect((await board("anna", copied.id)).tasks.map((entry) => entry.title)).toEqual(["Kabel"]);
  });

  it("does not choose an archived customer anew", async () => {
    const { acme, zeller } = await fill();
    for (const id of [acme, zeller]) {
      await as("chef").patch(`/api/customers/${id}`, { status: "ARCHIVED" }).expect(200);
    }
    const copied = (await copy("anna", { name: "Ohne Kunden" }).expect(201)).body as ProjectInfo;
    expect(copied.customer).toBeNull();
    expect(await find("anna", copied.id, "Firewall-Regelwerk prüfen")).toMatchObject({
      customer: null,
      customerInherited: true,
    });
  });

  it("keeps the order of the board, also where hidden tasks left gaps", async () => {
    const [a, b] = [await task("A"), await task("B")];
    await task("C");
    await task("D");
    // B goes to the trash; D moves to the top.
    await as("anna").del(`/api/tasks/${b}`).expect(204);
    const d = (await board("anna", projectId)).tasks.find((entry) => entry.title === "D");
    await as("anna")
      .patch(`/api/tasks/${d?.id ?? ""}`, { position: 0 })
      .expect(200);
    const copied = (await copy("anna", { name: "Kopie" }).expect(201)).body as ProjectInfo;
    expect(await titles("anna", copied.id)).toEqual({ Offen: ["D", "A", "C"], "In Arbeit": [] });
    // Places are counted anew: 0, 1, 2.
    expect((await board("anna", copied.id)).tasks.map((entry) => entry.position).sort()).toEqual([
      0, 1, 2,
    ]);
    expect(a).toBeTruthy();
  });

  it("refuses a project that is too large to copy in one go", async () => {
    await t.prisma.task.createMany({
      data: Array.from({ length: 2001 }, (_, index) => ({
        projectId,
        columnId: columns.open,
        title: `Aufgabe ${index}`,
        position: index,
        creatorId: ids.anna,
      })),
    });
    const answer = await copy("anna", { name: "Zu groß" }).expect(400);
    expect(answer.body).toMatchObject({ code: "PROJECT_TOO_LARGE" });
    expect(await listed("anna")).toEqual(["Kunden-Onboarding"]);
  });
});

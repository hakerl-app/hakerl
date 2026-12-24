import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Tasks (A1) inherit the rights of their project (spec 4.1).
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access, Chef is the admin.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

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

async function createTask(title: string, who: Who = "anna", extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies[who])
    .send({ title, ...extra })
    .expect(201);
  return response.body as { id: string; columnId: string; position: number };
}

describe("tasks (A1)", () => {
  it("starts a project as a board with three columns, the last one its done column (U6)", async () => {
    const empty = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(empty.body).toEqual({
      columns: [
        { id: expect.any(String), name: "Offen", position: 0, done: false, limit: null },
        { id: expect.any(String), name: "In Arbeit", position: 1, done: false, limit: null },
        { id: expect.any(String), name: "Erledigt", position: 2, done: true, limit: null },
      ],
      tasks: [],
      dependencies: [],
    });
    // A list keeps its one column and has no done column.
    const list = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Einkauf", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    const listBoard = await get(t.app, `/api/projects/${list.body.id}/board`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(listBoard.body.columns).toEqual([
      { id: expect.any(String), name: "Aufgaben", position: 0, done: false, limit: null },
    ]);
  });

  it("adds tasks at the end of the first column", async () => {
    const empty = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.anna)
      .expect(200);

    const first = await createTask("  Firewall-Regelwerk prüfen  ");
    const second = await createTask("Neuen Mitarbeiter anlegen", "tom", {
      description: "**Bis Freitag**",
    });
    expect(first).toMatchObject({ columnId: empty.body.columns[0].id, position: 0 });
    expect(second).toMatchObject({ position: 1 });

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks).toEqual([
      {
        id: first.id,
        projectId,
        columnId: first.columnId,
        title: "Firewall-Regelwerk prüfen",
        done: false,
        position: 0,
        dueDate: null,
        dueAt: null,
        deadline: null,
        approval: null,
        priority: "NONE",
        starred: false,
        assignees: [],
        labels: [],
        subtaskCount: 0,
        subtaskDoneCount: 0,
        attachmentCount: 0,
        cover: null,
        commentCount: 0,
        archivedAt: null,
        recurring: false,
        startDate: null,
        milestone: false,
        progress: 0,
        progressSet: false,
        estimateMinutes: null,
        loggedMinutes: 0,
        fields: {},
        customer: null,
      },
      {
        id: second.id,
        projectId,
        columnId: first.columnId,
        title: "Neuen Mitarbeiter anlegen",
        done: false,
        position: 1,
        dueDate: null,
        dueAt: null,
        deadline: null,
        approval: null,
        priority: "NONE",
        starred: false,
        assignees: [],
        labels: [],
        subtaskCount: 0,
        subtaskDoneCount: 0,
        attachmentCount: 0,
        cover: null,
        commentCount: 0,
        archivedAt: null,
        recurring: false,
        startDate: null,
        milestone: false,
        progress: 0,
        progressSet: false,
        estimateMinutes: null,
        loggedMinutes: 0,
        fields: {},
        customer: null,
      },
    ]);
  });

  it("shows a task with description, creator and timestamps", async () => {
    const task = await createTask("USV-Akkus nachbestellen", "tom", {
      description: "Typ **APC** prüfen",
    });
    const response = await get(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(response.body).toEqual({
      id: task.id,
      projectId,
      columnId: task.columnId,
      title: "USV-Akkus nachbestellen",
      description: "Typ **APC** prüfen",
      done: false,
      doneAt: null,
      position: 0,
      dueDate: null,
      dueAt: null,
      deadline: null,
      approval: null,
      priority: "NONE",
      starred: false,
      assignees: [],
      labels: [],
      subtaskCount: 0,
      subtaskDoneCount: 0,
      attachmentCount: 0,
      cover: null,
      commentCount: 0,
      archivedAt: null,
      recurring: false,
      startDate: null,
      milestone: false,
      progress: 0,
      progressSet: false,
      estimateMinutes: null,
      loggedMinutes: 0,
      fields: {},
      subtasks: [],
      attachments: [],
      recurrence: null,
      nextTask: null,
      customer: null,
      customerInherited: true,
      projectArchived: false,
      creator: { id: ids.tom, name: "tom", initials: "TO" },
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      projectName: "Kunden-Onboarding",
      role: "READ",
      watching: false,
      watchers: [],
    });
  });

  it("changes title and description and records when a task was checked off", async () => {
    const task = await createTask("Zertifikat verlängern");
    const edited = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ title: "Zertifikat verlängern (Mail)", description: "Läuft am 1.12. ab" })
      .expect(200);
    expect(edited.body).toMatchObject({
      title: "Zertifikat verlängern (Mail)",
      description: "Läuft am 1.12. ab",
      done: false,
    });

    const done = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    expect(done.body.done).toBe(true);
    expect(Date.now() - new Date(done.body.doneAt).getTime()).toBeLessThan(60_000);

    // Checking it off again does not move the timestamp; opening it clears it.
    const again = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    expect(again.body.doneAt).toBe(done.body.doneAt);
    const reopened = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: false })
      .expect(200);
    expect(reopened.body).toMatchObject({ done: false, doneAt: null });
  });

  it("moves a deleted task to the trash: gone from the board and the task view, still stored", async () => {
    const task = await createTask("Backup-Bericht kontrollieren");
    await del(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.tom).expect(204);

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(board.body.tasks).toEqual([]);
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.anna).expect(404);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ title: "X" })
      .expect(404);
    await expect(
      t.prisma.task.findUniqueOrThrow({ where: { id: task.id } }),
    ).resolves.toMatchObject({
      title: "Backup-Bericht kontrollieren",
      deletedAt: expect.any(Date),
    });
  });

  it("validates input", async () => {
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "   " })
      .expect(400);
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({})
      .expect(400);
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "x".repeat(301) })
      .expect(400);
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "X", creatorId: ids.max })
      .expect(400);
    await get(t.app, "/api/tasks/keine-uuid").set("Cookie", cookies.anna).expect(400);
    const task = await createTask("Gültig");
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ title: "" })
      .expect(400);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ creatorId: ids.max })
      .expect(400);
  });

  it("only accepts columns of the same project", async () => {
    const other = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Anderes", visibility: "PRIVATE" })
      .expect(201);
    const otherBoard = await get(t.app, `/api/projects/${other.body.id}/board`)
      .set("Cookie", cookies.anna)
      .expect(200);
    const refused = await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Falsche Spalte", columnId: otherBoard.body.columns[0].id })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "UNKNOWN_COLUMN" });
  });
});

describe("due date (A2, SPEC 4.2)", () => {
  it("stores a date without a time as a plain calendar day", async () => {
    const task = await createTask("Angebot schicken");
    const updated = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ due: { date: "2026-11-27" } })
      .expect(200);
    expect(updated.body).toMatchObject({ dueDate: "2026-11-27", dueAt: null });

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0]).toMatchObject({ dueDate: "2026-11-27", dueAt: null });
  });

  it("reads a time of day in the time zone of the user who sets it", async () => {
    const task = await createTask("Rückruf wegen Drucker");
    // Anna keeps the default zone Europe/Vienna: 10:00 is 09:00 UTC in winter, 08:00 UTC in summer.
    const winter = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ due: { date: "2026-11-27", time: "10:00" } })
      .expect(200);
    expect(winter.body).toMatchObject({ dueDate: "2026-11-27", dueAt: "2026-11-27T09:00:00.000Z" });
    const summer = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ due: { date: "2026-07-01", time: "10:00" } })
      .expect(200);
    expect(summer.body).toMatchObject({ dueDate: "2026-07-01", dueAt: "2026-07-01T08:00:00.000Z" });

    // Tom works from New York: the same clock time is a different instant.
    await patch(t.app, "/api/profile")
      .set("Cookie", cookies.tom)
      .send({ timezone: "America/New_York" })
      .expect(200);
    const abroad = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ due: { date: "2026-11-27", time: "10:00" } })
      .expect(200);
    expect(abroad.body).toMatchObject({ dueDate: "2026-11-27", dueAt: "2026-11-27T15:00:00.000Z" });
  });

  it("accepts a due date when creating and removes it with null", async () => {
    const task = await createTask("Mit Termin", "anna", {
      due: { date: "2026-12-01", time: "08:30" },
    });
    const created = await get(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(created.body).toMatchObject({
      dueDate: "2026-12-01",
      dueAt: "2026-12-01T07:30:00.000Z",
    });

    // Dropping the time keeps the day; null removes the due date.
    const dayOnly = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ due: { date: "2026-12-01", time: null } })
      .expect(200);
    expect(dayOnly.body).toMatchObject({ dueDate: "2026-12-01", dueAt: null });
    const cleared = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ due: null })
      .expect(200);
    expect(cleared.body).toMatchObject({ dueDate: null, dueAt: null });
    // Other changes leave the due date alone.
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ due: { date: "2026-12-24" } })
      .expect(200);
    const renamed = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ title: "Umbenannt" })
      .expect(200);
    expect(renamed.body).toMatchObject({ title: "Umbenannt", dueDate: "2026-12-24" });
  });

  it("rejects days and times that do not exist", async () => {
    const task = await createTask("Ungültig");
    for (const due of [
      { date: "2026-02-30" },
      { date: "27.11.2026" },
      { date: "2026-11-27", time: "24:00" },
      { time: "10:00" },
      "2026-11-27",
    ]) {
      await patch(t.app, `/api/tasks/${task.id}`)
        .set("Cookie", cookies.anna)
        .send({ due })
        .expect(400);
    }
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "X", due: { date: "2026-13-01" } })
      .expect(400);
  });

  it("needs Bearbeiten like every other change", async () => {
    const task = await createTask("Nur lesen");
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .send({ due: { date: "2026-11-27" } })
      .expect(403);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.fremd)
      .send({ due: { date: "2026-11-27" } })
      .expect(404);
  });
});

describe("priority and star (A6)", () => {
  it("knows four priority levels and the star", async () => {
    const task = await createTask("Wichtiges", "anna", { priority: "HIGH", starred: true });
    const created = await get(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(created.body).toMatchObject({ priority: "HIGH", starred: true });

    for (const priority of ["NONE", "LOW", "MEDIUM", "HIGH"]) {
      const updated = await patch(t.app, `/api/tasks/${task.id}`)
        .set("Cookie", cookies.tom)
        .send({ priority })
        .expect(200);
      expect(updated.body.priority).toBe(priority);
    }
    const unstarred = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ starred: false })
      .expect(200);
    expect(unstarred.body).toMatchObject({ starred: false, priority: "HIGH" });

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0]).toMatchObject({ priority: "HIGH", starred: false });
  });

  it("rejects unknown levels and is closed to readers", async () => {
    const task = await createTask("X");
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ priority: "URGENT" })
      .expect(400);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ priority: 3 })
      .expect(400);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ starred: "ja" })
      .expect(400);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .send({ starred: true })
      .expect(403);
  });
});

describe("assignment (A7, SPEC 4.1)", () => {
  it("assigns one or several people who have access to the project", async () => {
    const task = await createTask("Switch-Tausch vorbereiten");
    const assigned = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: [ids.tom, ids.max, ids.tom] })
      .expect(200);
    // Sorted by name; readers can be responsible too.
    expect(assigned.body.assignees).toEqual([
      { id: ids.max, name: "max", initials: "MA" },
      { id: ids.tom, name: "tom", initials: "TO" },
    ]);

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0].assignees.map((person: { name: string }) => person.name)).toEqual([
      "max",
      "tom",
    ]);

    // The list is replaced as a whole; other changes leave it alone.
    const replaced = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ assigneeIds: [ids.anna] })
      .expect(200);
    expect(replaced.body.assignees).toEqual([{ id: ids.anna, name: "anna", initials: "AN" }]);
    const renamed = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ title: "Switch-Tausch" })
      .expect(200);
    expect(renamed.body.assignees).toHaveLength(1);
    const cleared = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ assigneeIds: [] })
      .expect(200);
    expect(cleared.body.assignees).toEqual([]);
  });

  it("refuses people without access to the project, unknown and blocked users", async () => {
    const task = await createTask("Nicht für jeden");
    const refused = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: [ids.tom, ids.fremd] })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "ASSIGNEE_WITHOUT_ACCESS" });
    // The admin has no access to this private project either.
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: [ids.chef] })
      .expect(400);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: ["018f0000-0000-7000-8000-000000000000"] })
      .expect(400);
    await t.prisma.user.update({ where: { id: ids.tom }, data: { disabledAt: new Date() } });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: [ids.tom] })
      .expect(400);
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Neu", assigneeIds: [ids.fremd] })
      .expect(400);
    expect(await t.prisma.taskAssignee.count()).toBe(0);
  });

  it("lists the people who can be assigned: owner, shares, team members", async () => {
    const team = await post(t.app, "/api/teams")
      .set("Cookie", cookies.chef)
      .send({ name: "Technik", memberIds: [ids.fremd] })
      .expect(201);
    const before = await get(t.app, `/api/projects/${projectId}/people`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(before.body.map((person: { name: string }) => person.name)).toEqual([
      "anna",
      "max",
      "tom",
    ]);

    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", cookies.anna)
      .send({
        users: [{ userId: ids.max, role: "READ" }],
        teams: [{ teamId: team.body.id, role: "EDIT" }],
      })
      .expect(200);
    const after = await get(t.app, `/api/projects/${projectId}/people`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(after.body.map((person: { name: string }) => person.name)).toEqual([
      "anna",
      "fremd",
      "max",
    ]);
    // Through the team Fremd can now be assigned.
    const task = await createTask("Für das Team");
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: [ids.fremd] })
      .expect(200);

    await get(t.app, `/api/projects/${projectId}/people`).set("Cookie", cookies.chef).expect(404);
    await get(t.app, `/api/projects/${projectId}/people`).expect(401);
  });

  it("in a team-visible project every active user can be assigned", async () => {
    const open = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Offen", visibility: "TEAM" })
      .expect(201);
    const people = await get(t.app, `/api/projects/${open.body.id}/people`)
      .set("Cookie", cookies.fremd)
      .expect(200);
    expect(people.body).toHaveLength(5);
    const created = await post(t.app, `/api/projects/${open.body.id}/tasks`)
      .set("Cookie", cookies.fremd)
      .send({ title: "Für den Chef", assigneeIds: [ids.chef] })
      .expect(201);
    expect(created.body.assignees).toEqual([{ id: ids.chef, name: "chef", initials: "CH" }]);
  });

  it("is closed to readers", async () => {
    const task = await createTask("X");
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .send({ assigneeIds: [ids.max] })
      .expect(403);
  });
});

describe("customer of a task (C16, SPEC 4.5)", () => {
  it("takes the customer of the project unless the task has its own", async () => {
    const acme = await post(t.app, "/api/customers")
      .set("Cookie", cookies.chef)
      .send({ name: "ACME", code: "ACME" })
      .expect(201);
    const zeller = await post(t.app, "/api/customers")
      .set("Cookie", cookies.chef)
      .send({ name: "Zeller", code: "ZEL" })
      .expect(201);
    const task = await createTask("Kundentermin");

    const none = await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.max).expect(200);
    expect(none.body).toMatchObject({ customer: null, customerInherited: true });

    await patch(t.app, `/api/projects/${projectId}`)
      .set("Cookie", cookies.anna)
      .send({ customerId: acme.body.id })
      .expect(200);
    const inherited = await get(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(inherited.body).toMatchObject({ customer: { code: "ACME" }, customerInherited: true });

    const own = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ customerId: zeller.body.id })
      .expect(200);
    expect(own.body).toMatchObject({
      customer: { code: "ZEL", status: "ACTIVE" },
      customerInherited: false,
    });

    // Archived: stays visible on the task, but cannot be chosen anew.
    await patch(t.app, `/api/customers/${zeller.body.id}`)
      .set("Cookie", cookies.chef)
      .send({ status: "ARCHIVED" })
      .expect(200);
    const kept = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ title: "Kundentermin 2", customerId: zeller.body.id })
      .expect(200);
    expect(kept.body).toMatchObject({
      customer: { code: "ZEL", status: "ARCHIVED" },
      customerInherited: false,
    });
    const other = await createTask("Andere Aufgabe");
    // The board carries the customer that applies for every task, for its filter (C3).
    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    const onBoard = (id: string) =>
      (board.body.tasks as { id: string; customer: { code: string } | null }[]).find(
        (entry) => entry.id === id,
      )?.customer?.code;
    expect(onBoard(task.id)).toBe("ZEL");
    expect(onBoard(other.id)).toBe("ACME");
    const refused = await patch(t.app, `/api/tasks/${other.id}`)
      .set("Cookie", cookies.tom)
      .send({ customerId: zeller.body.id })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "CUSTOMER_ARCHIVED" });
    await patch(t.app, `/api/tasks/${other.id}`)
      .set("Cookie", cookies.tom)
      .send({ customerId: "018f0000-0000-7000-8000-000000000000" })
      .expect(400);

    // Null returns to the customer of the project.
    const back = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ customerId: null })
      .expect(200);
    expect(back.body).toMatchObject({ customer: { code: "ACME" }, customerInherited: true });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .send({ customerId: acme.body.id })
      .expect(403);
  });
});

describe("checklist (A8)", () => {
  it("adds items in order, checks them off one by one and reports the progress", async () => {
    const task = await createTask("Neuen Mitarbeiter anlegen");
    for (const title of ["Konto anlegen", "  Lizenz zuweisen ", "Gerät vorbereiten"]) {
      await post(t.app, `/api/tasks/${task.id}/subtasks`)
        .set("Cookie", cookies.tom)
        .send({ title })
        .expect(201);
    }
    const details = await get(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(details.body.subtasks).toEqual([
      { id: expect.any(String), title: "Konto anlegen", done: false, position: 0, minutes: null },
      { id: expect.any(String), title: "Lizenz zuweisen", done: false, position: 1, minutes: null },
      {
        id: expect.any(String),
        title: "Gerät vorbereiten",
        done: false,
        position: 2,
        minutes: null,
      },
    ]);

    const [first, second, third] = details.body.subtasks as { id: string }[];
    const checked = await patch(t.app, `/api/subtasks/${second?.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    expect(checked.body).toMatchObject({ subtaskCount: 3, subtaskDoneCount: 1 });
    expect(checked.body.subtasks.map((item: { done: boolean }) => item.done)).toEqual([
      false,
      true,
      false,
    ]);

    // The board carries the progress for the cards.
    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0]).toMatchObject({ subtaskCount: 3, subtaskDoneCount: 1 });

    const renamed = await patch(t.app, `/api/subtasks/${first?.id}`)
      .set("Cookie", cookies.tom)
      .send({ title: "Konto in M365 anlegen" })
      .expect(200);
    expect(renamed.body.subtasks[0]).toMatchObject({ title: "Konto in M365 anlegen", done: false });

    const removed = await del(t.app, `/api/subtasks/${third?.id}`)
      .set("Cookie", cookies.tom)
      .expect(200);
    expect(removed.body).toMatchObject({ subtaskCount: 2, subtaskDoneCount: 1 });
    // Checking the task itself off leaves the checklist as it is.
    const done = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    expect(done.body).toMatchObject({ done: true, subtaskDoneCount: 1 });
  });

  it("puts a removed item back at its place and with its tick (V52)", async () => {
    const task = await createTask("Neuen Mitarbeiter anlegen");
    for (const title of ["Konto anlegen", "Lizenz zuweisen", "Gerät vorbereiten"]) {
      await post(t.app, `/api/tasks/${task.id}/subtasks`)
        .set("Cookie", cookies.tom)
        .send({ title })
        .expect(201);
    }
    const before = (await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.tom)).body
      .subtasks as { id: string; position: number }[];
    const second = before[1];
    await patch(t.app, `/api/subtasks/${second?.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    await del(t.app, `/api/subtasks/${second?.id}`).set("Cookie", cookies.tom).expect(200);

    const back = await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.tom)
      .send({ title: "Lizenz zuweisen", done: true, position: second?.position })
      .expect(201);
    expect(
      (back.body.subtasks as { title: string; done: boolean }[]).map((item) => [
        item.title,
        item.done,
      ]),
    ).toEqual([
      ["Konto anlegen", false],
      ["Lizenz zuweisen", true],
      ["Gerät vorbereiten", false],
    ]);
    expect(back.body).toMatchObject({ subtaskCount: 3, subtaskDoneCount: 1 });
    // At the top, too; a place past the end means the end.
    const top = await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.tom)
      .send({ title: "Zuerst", position: 0 })
      .expect(201);
    const end = await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.tom)
      .send({ title: "Zuletzt", position: 999 })
      .expect(201);
    expect(top.body.subtasks[0]).toMatchObject({ title: "Zuerst", done: false });
    expect(end.body.subtasks.at(-1)).toMatchObject({ title: "Zuletzt" });
    await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.tom)
      .send({ title: "Falsch", position: -1 })
      .expect(400);
    // A reader cannot bring an item back either.
    await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.max)
      .send({ title: "Lizenz zuweisen", done: true, position: 1 })
      .expect(403);
  });

  it("validates input and follows the rights of the project", async () => {
    const task = await createTask("Mit Liste");
    const added = await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Punkt" })
      .expect(201);
    const subtaskId = added.body.subtasks[0].id as string;

    await post(t.app, `/api/tasks/${task.id}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: " " })
      .expect(400);
    await patch(t.app, `/api/subtasks/${subtaskId}`)
      .set("Cookie", cookies.anna)
      .send({ done: "ja" })
      .expect(400);
    await patch(t.app, "/api/subtasks/018f0000-0000-7000-8000-000000000000")
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(404);

    // Reader: 403. Foreign user and admin: the item does not exist.
    for (const call of [
      post(t.app, `/api/tasks/${task.id}/subtasks`).send({ title: "Von Max" }),
      patch(t.app, `/api/subtasks/${subtaskId}`).send({ done: true }),
      del(t.app, `/api/subtasks/${subtaskId}`),
    ]) {
      await call.set("Cookie", cookies.max).expect(403);
    }
    for (const who of ["fremd", "chef"] as const) {
      await post(t.app, `/api/tasks/${task.id}/subtasks`)
        .set("Cookie", cookies[who])
        .send({ title: "X" })
        .expect(404);
      await patch(t.app, `/api/subtasks/${subtaskId}`)
        .set("Cookie", cookies[who])
        .send({ done: true })
        .expect(404);
      await del(t.app, `/api/subtasks/${subtaskId}`).set("Cookie", cookies[who]).expect(404);
    }
    await patch(t.app, `/api/subtasks/${subtaskId}`).send({ done: true }).expect(401);
    await expect(t.prisma.subtask.findMany()).resolves.toMatchObject([
      { title: "Punkt", done: false },
    ]);
  });
});

describe("labels (A9)", () => {
  it("lets everybody define labels in the token colours and put them on tasks", async () => {
    const netz = await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: " Netzwerk ", color: "blau" })
      .expect(201);
    expect(netz.body).toEqual({ id: expect.any(String), name: "Netzwerk", color: "blau" });
    const dringend = await post(t.app, "/api/labels")
      .set("Cookie", cookies.tom)
      .send({ name: "Dringend", color: "rot" })
      .expect(201);

    const list = await get(t.app, "/api/labels").set("Cookie", cookies.fremd).expect(200);
    expect(list.body.map((label: { name: string }) => label.name)).toEqual([
      "Dringend",
      "Netzwerk",
    ]);

    const task = await createTask("Firewall-Regelwerk prüfen");
    const labelled = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ labelIds: [netz.body.id, dringend.body.id, netz.body.id] })
      .expect(200);
    expect(labelled.body.labels).toEqual([
      { id: dringend.body.id, name: "Dringend", color: "rot" },
      { id: netz.body.id, name: "Netzwerk", color: "blau" },
    ]);
    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0].labels).toHaveLength(2);

    const fewer = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.tom)
      .send({ labelIds: [netz.body.id] })
      .expect(200);
    expect(fewer.body.labels).toEqual([{ id: netz.body.id, name: "Netzwerk", color: "blau" }]);
  });

  it("rejects unknown colours, duplicate names and unknown labels", async () => {
    await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: "Netzwerk", color: "blau" })
      .expect(201);
    const duplicate = await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: "Netzwerk", color: "rot" })
      .expect(409);
    expect(duplicate.body).toMatchObject({ code: "NAME_TAKEN" });
    // The same name in another case is the same label.
    const otherCase = await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: "NETZWERK", color: "rot" })
      .expect(409);
    expect(otherCase.body).toMatchObject({ code: "NAME_TAKEN" });
    await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: "Bunt", color: "#ff0000" })
      .expect(400);
    await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: "", color: "blau" })
      .expect(400);
    await post(t.app, "/api/labels").send({ name: "X", color: "blau" }).expect(401);

    const task = await createTask("X");
    const unknown = await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ labelIds: ["018f0000-0000-7000-8000-000000000000"] })
      .expect(400);
    expect(unknown.body).toMatchObject({ code: "UNKNOWN_LABEL" });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.max)
      .send({ labelIds: [] })
      .expect(403);
  });

  it("leaves renaming and deleting to admins; deleting removes the label from tasks", async () => {
    const label = await post(t.app, "/api/labels")
      .set("Cookie", cookies.max)
      .send({ name: "Bestellung", color: "bernstein" })
      .expect(201);
    const task = await createTask("USV-Akkus nachbestellen");
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ labelIds: [label.body.id] })
      .expect(200);

    await patch(t.app, `/api/labels/${label.body.id}`)
      .set("Cookie", cookies.max)
      .send({ name: "Gekapert" })
      .expect(403);
    await del(t.app, `/api/labels/${label.body.id}`).set("Cookie", cookies.max).expect(403);

    const renamed = await patch(t.app, `/api/labels/${label.body.id}`)
      .set("Cookie", cookies.chef)
      .send({ name: "Einkauf", color: "gruen" })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: "Einkauf", color: "gruen" });
    const seen = await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.max).expect(200);
    expect(seen.body.labels).toEqual([{ id: label.body.id, name: "Einkauf", color: "gruen" }]);

    await del(t.app, `/api/labels/${label.body.id}`).set("Cookie", cookies.chef).expect(204);
    await del(t.app, `/api/labels/${label.body.id}`).set("Cookie", cookies.chef).expect(404);
    const after = await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.max).expect(200);
    expect(after.body.labels).toEqual([]);
  });
});

describe("tasks inherit the rights of their project (SPEC 4.1)", () => {
  it("Nur lesen: sees tasks but cannot create, change or delete them", async () => {
    const task = await createTask("Lesbar");
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.max).expect(200);

    const calls = [
      post(t.app, `/api/projects/${projectId}/tasks`).send({ title: "Von Max" }),
      patch(t.app, `/api/tasks/${task.id}`).send({ done: true }),
      del(t.app, `/api/tasks/${task.id}`),
    ];
    for (const call of calls) {
      const response = await call.set("Cookie", cookies.max).expect(403);
      expect(response.body).toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(t.prisma.task.findMany()).resolves.toMatchObject([
      { title: "Lesbar", done: false, deletedAt: null },
    ]);
  });

  it("no access: project and tasks do not exist for a foreign user", async () => {
    const task = await createTask("Geheim");
    const calls = [
      get(t.app, `/api/projects/${projectId}/board`),
      post(t.app, `/api/projects/${projectId}/tasks`).send({ title: "Eingeschleust" }),
      get(t.app, `/api/tasks/${task.id}`),
      patch(t.app, `/api/tasks/${task.id}`).send({ title: "Gekapert" }),
      del(t.app, `/api/tasks/${task.id}`),
    ];
    for (const call of calls) {
      const response = await call.set("Cookie", cookies.fremd).expect(404);
      expect(response.body).toMatchObject({ code: "NOT_FOUND" });
    }
    await expect(t.prisma.task.findMany()).resolves.toMatchObject([
      { title: "Geheim", deletedAt: null },
    ]);
  });

  it("the admin has no insight into tasks of other people's private projects", async () => {
    const task = await createTask("Geheim");
    await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies.chef).expect(404);
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.chef).expect(404);
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.chef)
      .send({ done: true })
      .expect(404);
  });

  it("losing the share removes the access to the tasks at once", async () => {
    const task = await createTask("Vorübergehend sichtbar");
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.tom).expect(200);
    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [] })
      .expect(200);
    await get(t.app, `/api/tasks/${task.id}`).set("Cookie", cookies.tom).expect(404);
  });

  it("requires a sign-in", async () => {
    const task = await createTask("X");
    await get(t.app, `/api/projects/${projectId}/board`).expect(401);
    await get(t.app, `/api/tasks/${task.id}`).expect(401);
    await post(t.app, `/api/projects/${projectId}/tasks`).send({ title: "X" }).expect(401);
    await del(t.app, `/api/tasks/${task.id}`).expect(401);
  });
});

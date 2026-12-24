import {
  type BoardInfo,
  PROJECT_COPY_MAX_TASKS,
  type ProjectTemplateInfo,
  type TaskDetails,
  type TaskTemplateInfo,
  TEMPLATES_PER_USER,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { TemplatesService } from "../src/templates/templates.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Templates (E1, E2): a task or a project kept as a pattern. Cast: Anna owns a private project
// that Max reads and Tom edits; Tom owns a team project; Fremd owns a private project nobody
// else sees; Chef is the admin. "Now" is Thursday 26 November 2026, 11:00 in Vienna.

const NOW = new Date("2026-11-26T10:00:00.000Z");
const VIENNA = "Europe/Vienna";

let t: TestApp;
let service: TemplatesService;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;
const OWNER: Record<keyof typeof projects, Who> = {
  private: "anna",
  team: "tom",
  foreign: "fremd",
};

beforeAll(async () => {
  t = await createTestApp();
  service = t.app.get(TemplatesService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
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

const actor = (who: Who) => ({ id: ids[who], timezone: VIENNA });

async function task(project: keyof typeof projects, title: string, extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projects[project]}/tasks`)
    .set("Cookie", cookies[OWNER[project]])
    .send({ title, ...extra })
    .expect(201);
  return response.body.id as string;
}

async function label(name: string): Promise<string> {
  return (
    await post(t.app, "/api/labels")
      .set("Cookie", cookies.anna)
      .send({ name, color: "blau" })
      .expect(201)
  ).body.id as string;
}

async function subtask(taskId: string, title: string, minutes?: number) {
  await post(t.app, `/api/tasks/${taskId}/subtasks`)
    .set("Cookie", cookies.anna)
    .send({ title, ...(minutes ? { minutes } : {}) })
    .expect(201);
}

const board = async (who: Who, projectId: string) =>
  (await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies[who]).expect(200))
    .body as BoardInfo;

/** A task with all a template keeps, and what it leaves behind (people, comments). */
async function fullTask(): Promise<string> {
  const id = await task("private", "Zugang einrichten", {
    description: "Für **neue** Leute",
    priority: "HIGH",
    start: "2026-12-01",
    due: { date: "2026-12-04", time: "14:30" },
    assigneeIds: [ids.tom],
  });
  const network = await label("Netzwerk");
  await patch(t.app, `/api/tasks/${id}`)
    .set("Cookie", cookies.anna)
    .send({ labelIds: [network] })
    .expect(200);
  await subtask(id, "Konto anlegen", 15);
  await subtask(id, "Passwort schicken");
  await post(t.app, `/api/tasks/${id}/comments`)
    .set("Cookie", cookies.anna)
    .send({ body: "Bitte bis Freitag" })
    .expect(201);
  return id;
}

const taskTemplates = async (who: Who) =>
  (await get(t.app, "/api/task-templates").set("Cookie", cookies[who]).expect(200))
    .body as TaskTemplateInfo[];
const projectTemplates = async (who: Who) =>
  (await get(t.app, "/api/project-templates").set("Cookie", cookies[who]).expect(200))
    .body as ProjectTemplateInfo[];

async function keepTask(who: Who, taskId: string, name: string, visibility = "PRIVATE") {
  const list = (
    await post(t.app, "/api/task-templates")
      .set("Cookie", cookies[who])
      .send({ taskId, name, visibility })
      .expect(201)
  ).body as TaskTemplateInfo[];
  const found = list.find((entry) => entry.name === name);
  if (!found) throw new Error("The new template is missing from the answer");
  return found;
}

async function keepProject(who: Who, projectId: string, name: string, visibility = "PRIVATE") {
  const list = (
    await post(t.app, "/api/project-templates")
      .set("Cookie", cookies[who])
      .send({ projectId, name, visibility })
      .expect(201)
  ).body as ProjectTemplateInfo[];
  const found = list.find((entry) => entry.name === name);
  if (!found) throw new Error("The new template is missing from the answer");
  return found;
}

describe("task templates (E1)", () => {
  it("keep title, description, priority, labels, checklist and days from the earliest day", async () => {
    const id = await fullTask();
    const template = await keepTask("anna", id, "Neuer Zugang");
    expect(template).toMatchObject({
      name: "Neuer Zugang",
      visibility: "PRIVATE",
      owner: { id: ids.anna },
      mine: true,
      content: {
        title: "Zugang einrichten",
        description: "Für **neue** Leute",
        priority: "HIGH",
        labelIds: [expect.any(String)],
        subtasks: [
          { title: "Konto anlegen", minutes: 15 },
          { title: "Passwort schicken", minutes: null },
        ],
        // The start is the earliest day: day 0; the due day three days later, at its time.
        start: 0,
        due: { day: 3, time: "14:30" },
        milestone: false,
      },
    });
    // Reading is enough: Max may keep Anna's task as his own template.
    await keepTask("max", id, "Von Anna");
    expect((await taskTemplates("max")).map((entry) => entry.name)).toEqual(["Von Anna"]);
  });

  it("make a new task with days from today, labels and an open checklist, without people", async () => {
    const id = await fullTask();
    // Shared with the team: Tom uses it in his own project.
    const template = await keepTask("anna", id, "Neuer Zugang", "TEAM");
    const created = await service.applyTaskTemplate(
      actor("tom"),
      template.id,
      { projectId: projects.team },
      NOW,
    );
    expect(created).toMatchObject({
      projectId: projects.team,
      title: "Zugang einrichten",
      description: "Für **neue** Leute",
      priority: "HIGH",
      startDate: "2026-11-26",
      dueDate: "2026-11-29",
      dueAt: "2026-11-29T13:30:00.000Z",
      assignees: [],
      done: false,
    });
    expect(created.labels.map((entry) => entry.name)).toEqual(["Netzwerk"]);
    expect(created.subtasks.map((entry) => [entry.title, entry.done, entry.minutes])).toEqual([
      ["Konto anlegen", false, 15],
      ["Passwort schicken", false, null],
    ]);
    // Over the network as well, into a column of choice.
    const columns = (await board("anna", projects.private)).columns;
    const second = columns[1]?.id ?? "";
    const answer = await post(t.app, `/api/task-templates/${template.id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ projectId: projects.private, columnId: second })
      .expect(201);
    expect((answer.body as TaskDetails).columnId).toBe(second);
    // With a title of its own.
    const named = await post(t.app, `/api/task-templates/${template.id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ projectId: projects.private, title: "Zugang für Max" })
      .expect(201);
    expect(named.body).toMatchObject({ title: "Zugang für Max", priority: "HIGH" });
  });

  it("leave out labels deleted since", async () => {
    const id = await fullTask();
    const template = await keepTask("anna", id, "Neuer Zugang");
    await del(t.app, `/api/labels/${template.content.labelIds[0] ?? ""}`)
      .set("Cookie", cookies.chef)
      .expect(204);
    const created = await service.applyTaskTemplate(
      actor("anna"),
      template.id,
      { projectId: projects.private },
      NOW,
    );
    expect(created.labels).toEqual([]);
  });

  it("keep a milestone a milestone, without a start", async () => {
    const id = await task("private", "Livegang", {
      due: { date: "2026-12-10", time: null },
      milestone: true,
    });
    const template = await keepTask("anna", id, "Livegang");
    expect(template.content).toMatchObject({ milestone: true, start: null, due: { day: 0 } });
    const created = await service.applyTaskTemplate(
      actor("anna"),
      template.id,
      { projectId: projects.private },
      NOW,
    );
    expect(created).toMatchObject({ milestone: true, startDate: null, dueDate: "2026-11-26" });
  });

  it("need a task the user can read, and Bearbeiten where they are used", async () => {
    const hidden = await task("foreign", "Geheim");
    await post(t.app, "/api/task-templates")
      .set("Cookie", cookies.anna)
      .send({ taskId: hidden, name: "Geklaut" })
      .expect(404);
    const template = await keepTask("anna", await task("private", "Vorlage"), "Vorlage");
    // Max only reads the project.
    await patch(t.app, `/api/task-templates/${template.id}`)
      .set("Cookie", cookies.anna)
      .send({ visibility: "TEAM" })
      .expect(200);
    await post(t.app, `/api/task-templates/${template.id}/apply`)
      .set("Cookie", cookies.max)
      .send({ projectId: projects.private })
      .expect(403);
    await post(t.app, `/api/task-templates/${template.id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ projectId: projects.foreign })
      .expect(404);
  });
});

describe("who sees a template (E1, E2)", () => {
  it("keeps a private template to its owner; the team template is seen and used by all", async () => {
    const template = await keepTask("anna", await task("private", "Vorlage"), "Meine");
    for (const who of ["max", "tom", "fremd", "chef"] as const) {
      expect(await taskTemplates(who)).toEqual([]);
      await post(t.app, `/api/task-templates/${template.id}/apply`)
        .set("Cookie", cookies[who])
        .send({ projectId: projects.team })
        .expect(404);
      await patch(t.app, `/api/task-templates/${template.id}`)
        .set("Cookie", cookies[who])
        .send({ name: "Gestohlen" })
        .expect(404);
      await del(t.app, `/api/task-templates/${template.id}`)
        .set("Cookie", cookies[who])
        .expect(404);
    }
    await patch(t.app, `/api/task-templates/${template.id}`)
      .set("Cookie", cookies.anna)
      .send({ visibility: "TEAM" })
      .expect(200);
    const seen = await taskTemplates("fremd");
    expect(seen).toMatchObject([{ id: template.id, mine: false, owner: { id: ids.anna } }]);
    await post(t.app, `/api/task-templates/${template.id}/apply`)
      .set("Cookie", cookies.fremd)
      .send({ projectId: projects.foreign })
      .expect(201);
    // Only the owner renames, shares or deletes.
    for (const who of ["fremd", "chef"] as const) {
      const answer = await patch(t.app, `/api/task-templates/${template.id}`)
        .set("Cookie", cookies[who])
        .send({ name: "Gestohlen" })
        .expect(403);
      expect(answer.body.code).toBe("FORBIDDEN");
      await del(t.app, `/api/task-templates/${template.id}`)
        .set("Cookie", cookies[who])
        .expect(403);
    }
    await del(t.app, `/api/task-templates/${template.id}`).set("Cookie", cookies.anna).expect(200);
    expect(await taskTemplates("fremd")).toEqual([]);
  });

  it("never share a name within one owner and kind, whatever the letter case", async () => {
    const id = await task("private", "Vorlage");
    await keepTask("anna", id, "Onboarding");
    const answer = await post(t.app, "/api/task-templates")
      .set("Cookie", cookies.anna)
      .send({ taskId: id, name: "ONBOARDING" })
      .expect(409);
    expect(answer.body.code).toBe("NAME_TAKEN");
    // Another kind or another owner may use the name.
    await keepProject("anna", projects.private, "Onboarding");
    await keepTask("tom", id, "Onboarding");
    const same = await Promise.all(
      Array.from({ length: 4 }, () =>
        post(t.app, "/api/task-templates")
          .set("Cookie", cookies.max)
          .send({ taskId: id, name: "Gleich" }),
      ),
    );
    expect(same.map((entry) => entry.status).sort()).toEqual([201, 409, 409, 409]);
  });

  it("are limited in number", async () => {
    await t.prisma.taskTemplate.createMany({
      data: Array.from({ length: TEMPLATES_PER_USER }, (_, index) => ({
        ownerId: ids.anna,
        name: `Vorlage ${String(index)}`,
        content: {},
      })),
    });
    const answer = await post(t.app, "/api/task-templates")
      .set("Cookie", cookies.anna)
      .send({ taskId: await task("private", "Eine zu viel"), name: "Eine zu viel" })
      .expect(400);
    expect(answer.body.code).toBe("TOO_MANY_TEMPLATES");
  });

  it("refuse what a template cannot hold, with a reason and nothing stored (review)", async () => {
    // Days more than ten years apart: a task may have them, a template not.
    const long = await task("private", "Langes Vorhaben", {
      start: "2026-12-01",
      due: { date: "2040-12-01", time: null },
    });
    const one = await post(t.app, "/api/task-templates")
      .set("Cookie", cookies.anna)
      .send({ taskId: long, name: "Zu lang" })
      .expect(400);
    expect(one.body.code).toBe("TEMPLATE_TOO_LARGE");
    const whole = await post(t.app, "/api/project-templates")
      .set("Cookie", cookies.anna)
      .send({ projectId: projects.private, name: "Zu lang" })
      .expect(400);
    expect(whole.body.code).toBe("TEMPLATE_TOO_LARGE");
    expect(await t.prisma.taskTemplate.count()).toBe(0);
    expect(await t.prisma.projectTemplate.count()).toBe(0);
    // The name is free for what fits.
    await keepTask("anna", await task("private", "Kurz"), "Zu lang");
  });

  it("need a session and sound input", async () => {
    const id = await task("private", "Vorlage");
    const template = await keepTask("anna", id, "Vorlage");
    await get(t.app, "/api/task-templates").expect(401);
    await get(t.app, "/api/project-templates").expect(401);
    await post(t.app, "/api/task-templates").send({ taskId: id, name: "A" }).expect(401);
    await post(t.app, "/api/project-templates")
      .send({ projectId: projects.private, name: "A" })
      .expect(401);
    await patch(t.app, `/api/task-templates/${template.id}`).send({ name: "A" }).expect(401);
    await del(t.app, `/api/task-templates/${template.id}`).expect(401);
    await post(t.app, `/api/task-templates/${template.id}/apply`)
      .send({ projectId: projects.private })
      .expect(401);
    await post(t.app, `/api/project-templates/${template.id}/apply`)
      .send({ name: "A", start: "2026-12-01" })
      .expect(401);

    const send = (body: object) =>
      post(t.app, "/api/task-templates").set("Cookie", cookies.anna).send(body);
    await send({ taskId: id, name: "  " }).expect(400);
    await send({ taskId: id, name: "x".repeat(101) }).expect(400);
    await send({ taskId: "keine-id", name: "A" }).expect(400);
    await send({ taskId: id, name: "A", visibility: "ALL" }).expect(400);
    await send({ taskId: id, name: "A", content: {} }).expect(400);
    await patch(t.app, `/api/task-templates/${template.id}`)
      .set("Cookie", cookies.anna)
      .send({ content: {} })
      .expect(400);
    await post(t.app, `/api/project-templates/${template.id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ name: "A", start: "2026-02-30" })
      .expect(400);
  });
});

describe("project templates (E2)", () => {
  async function plannedProject() {
    const customer = (
      await post(t.app, "/api/customers")
        .set("Cookie", cookies.chef)
        .send({ name: "Zeller GmbH", code: "zel" })
        .expect(201)
    ).body.id as string;
    await patch(t.app, `/api/projects/${projects.private}`)
      .set("Cookie", cookies.anna)
      .send({ customerId: customer })
      .expect(200);
    const { columns } = await board("anna", projects.private);
    const [open, , done] = columns;
    const kickoff = await task("private", "Kickoff", {
      start: "2026-12-07",
      due: { date: "2026-12-08", time: null },
      priority: "HIGH",
    });
    const setup = await task("private", "Einrichtung", {
      start: "2026-12-09",
      due: { date: "2026-12-14", time: null },
    });
    await subtask(setup, "Server bestellen", 30);
    await task("private", "Livegang", { due: { date: "2026-12-18", time: null }, milestone: true });
    const finished = await task("private", "Schon erledigt", { columnId: done?.id });
    await post(t.app, `/api/tasks/${setup}/relations`)
      .set("Cookie", cookies.anna)
      .send({ kind: "WAITS_FOR", taskId: kickoff })
      .expect(201);
    // In the trash: not part of the template.
    const binned = await task("private", "Im Papierkorb");
    await del(t.app, `/api/tasks/${binned}`).set("Cookie", cookies.anna).expect(204);
    return { customer, open, done, finished };
  }

  it("keep columns, customer, tasks, milestones and predecessors, days from the earliest day", async () => {
    await plannedProject();
    const template = await keepProject("anna", projects.private, "Neuer Kunde", "TEAM");
    expect(template).toMatchObject({
      name: "Neuer Kunde",
      visibility: "TEAM",
      kind: "PROJECT",
      columns: ["Offen", "In Arbeit", "Erledigt"],
      taskCount: 4,
      milestoneCount: 1,
      days: 11,
    });
    // A person who only reads may keep it, also an archived project; the inbox never.
    await keepProject("max", projects.private, "Kopie von Anna");
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body;
    expect(
      (
        await post(t.app, "/api/project-templates")
          .set("Cookie", cookies.anna)
          .send({ projectId: inbox.id, name: "Eingang" })
          .expect(400)
      ).body.code,
    ).toBe("INBOX_FIXED");
    await post(t.app, "/api/project-templates")
      .set("Cookie", cookies.anna)
      .send({ projectId: projects.foreign, name: "Geklaut" })
      .expect(404);
    await post(t.app, `/api/projects/${projects.team}/archive`)
      .set("Cookie", cookies.tom)
      .expect(200);
    await keepProject("tom", projects.team, "Aus dem Archiv");
  });

  it("make a new project with the days from its start date, all in one step", async () => {
    await plannedProject();
    const template = await keepProject("anna", projects.private, "Neuer Kunde", "TEAM");
    const answer = await post(t.app, `/api/project-templates/${template.id}/apply`)
      .set("Cookie", cookies.fremd)
      .send({ name: "Kunde Huber", start: "2027-03-01" })
      .expect(201);
    const created = answer.body as { id: string; name: string; owner: { id: string } };
    expect(created).toMatchObject({
      name: "Kunde Huber",
      owner: { id: ids.fremd },
      visibility: "PRIVATE",
      customer: { name: "Zeller GmbH" },
    });
    const { columns, tasks, dependencies } = await board("fremd", created.id);
    expect(columns.map((column) => [column.name, column.done])).toEqual([
      ["Offen", false],
      ["In Arbeit", false],
      ["Erledigt", true],
    ]);
    const byTitle = new Map(tasks.map((entry) => [entry.title, entry]));
    expect(tasks.map((entry) => entry.title).sort()).toEqual([
      "Einrichtung",
      "Kickoff",
      "Livegang",
      "Schon erledigt",
    ]);
    expect(byTitle.get("Kickoff")).toMatchObject({
      startDate: "2027-03-01",
      dueDate: "2027-03-02",
      priority: "HIGH",
      done: false,
    });
    expect(byTitle.get("Einrichtung")).toMatchObject({
      startDate: "2027-03-03",
      dueDate: "2027-03-08",
      subtaskCount: 1,
    });
    expect(byTitle.get("Livegang")).toMatchObject({ milestone: true, dueDate: "2027-03-12" });
    // What lay in the done column starts open, in the first other column.
    expect(byTitle.get("Schon erledigt")).toMatchObject({
      done: false,
      columnId: columns[0]?.id,
    });
    expect(dependencies).toEqual([
      { fromId: byTitle.get("Kickoff")?.id, toId: byTitle.get("Einrichtung")?.id },
    ]);
    // Nobody else sees the new project.
    await get(t.app, `/api/projects/${created.id}`).set("Cookie", cookies.anna).expect(404);
  });

  it("leave out a customer archived since", async () => {
    const { customer } = await plannedProject();
    const template = await keepProject("anna", projects.private, "Neuer Kunde");
    await patch(t.app, `/api/customers/${customer}`)
      .set("Cookie", cookies.chef)
      .send({ status: "ARCHIVED" })
      .expect(200);
    const answer = await post(t.app, `/api/project-templates/${template.id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ name: "Ohne Kunde", start: "2027-01-04", visibility: "TEAM" })
      .expect(201);
    expect(answer.body).toMatchObject({ customer: null, visibility: "TEAM" });
  });

  it("refuse a project too large to keep", async () => {
    const { open } = await plannedProject();
    await t.prisma.task.createMany({
      data: Array.from({ length: PROJECT_COPY_MAX_TASKS }, (_, position) => ({
        projectId: projects.private,
        columnId: open?.id ?? "",
        title: `Aufgabe ${String(position)}`,
        position: 100 + position,
        creatorId: ids.anna,
      })),
    });
    const answer = await post(t.app, "/api/project-templates")
      .set("Cookie", cookies.anna)
      .send({ projectId: projects.private, name: "Zu groß" })
      .expect(400);
    expect(answer.body.code).toBe("PROJECT_TOO_LARGE");
  });

  it("keep a private project template to its owner", async () => {
    const template = await keepProject("anna", projects.private, "Meine");
    expect(await projectTemplates("tom")).toEqual([]);
    await post(t.app, `/api/project-templates/${template.id}/apply`)
      .set("Cookie", cookies.tom)
      .send({ name: "Gestohlen", start: "2027-01-04" })
      .expect(404);
    await patch(t.app, `/api/project-templates/${template.id}`)
      .set("Cookie", cookies.anna)
      .send({ name: "Umbenannt" })
      .expect(200);
    expect((await projectTemplates("anna")).map((entry) => entry.name)).toEqual(["Umbenannt"]);
    await del(t.app, `/api/project-templates/${template.id}`)
      .set("Cookie", cookies.tom)
      .expect(404);
    await del(t.app, `/api/project-templates/${template.id}`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(await projectTemplates("anna")).toEqual([]);
  });
});

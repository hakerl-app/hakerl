import { addDays, dateInZone, type TaskDetails, type TaskSummary } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DueNotices } from "../src/notifications/due-notices.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The hard deadline of a task (A20, spec 4.2): "muss fertig sein bis", a day of its
// own next to the due date. Cast: Anna owns the project, Max reads, Tom edits, Fremd has no
// access. Everybody lives in Europe/Vienna.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
const today = () => dateInZone(new Date(), "Europe/Vienna");
const inDays = (days: number) => addDays(today(), days);

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Website", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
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

const create = async (body: object, who: Who = "anna") =>
  (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies[who])
      .send({ title: "Angebot", ...body })
      .expect(201)
  ).body as TaskDetails;
const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);
const read = async (path: string, who: Who = "anna") =>
  (await get(t.app, path).set("Cookie", cookies[who]).expect(200)).body as unknown;
const view = async (name: string, who: Who = "anna") =>
  ((await read(`/api/views/${name}`, who)) as TaskSummary[]).map((task) => task.title).sort();

describe("the hard deadline of a task (A20)", () => {
  it("is set, changed and removed, and does not depend on the due date", async () => {
    const task = await create({
      due: { date: "2030-03-12", time: null },
      deadline: "2030-03-10",
    });
    // Due after the deadline: allowed, the interface says so.
    expect(task).toMatchObject({ dueDate: "2030-03-12", deadline: "2030-03-10" });
    expect((await change("tom", task.id, { due: null }).expect(200)).body).toMatchObject({
      dueDate: null,
      deadline: "2030-03-10",
    });
    expect((await change("anna", task.id, { deadline: null }).expect(200)).body).toMatchObject({
      deadline: null,
    });
    await change("anna", task.id, { deadline: "2030-02-30" }).expect(400);
  });

  it("is changed by editors only; for others the task does not exist", async () => {
    const task = await create({ deadline: "2030-03-10" });
    await change("max", task.id, { deadline: "2030-03-11" }).expect(403);
    await change("fremd", task.id, { deadline: "2030-03-11" }).expect(404);
    expect(await read(`/api/tasks/${task.id}`)).toMatchObject({ deadline: "2030-03-10" });
  });

  it("stands in the history with the day before and after", async () => {
    const task = await create({});
    await change("tom", task.id, { deadline: "2030-03-10" }).expect(200);
    const events = await t.prisma.taskEvent.findMany({
      where: { taskId: task.id, field: "deadline" },
    });
    expect(events).toMatchObject([{ actorId: ids.tom, after: "2030-03-10" }]);
  });

  it("puts a task without a due date into the views by its day", async () => {
    await create({ title: "Verpasst", deadline: inDays(-1) });
    await create({ title: "Heute", deadline: today() });
    await create({ title: "Nächste Woche", deadline: inDays(7) });
    await create({ title: "Ohne alles" });
    expect(await view("overdue")).toEqual(["Verpasst"]);
    expect(await view("today")).toEqual(["Heute"]);
    expect(await view("planned")).toEqual(["Heute", "Nächste Woche", "Verpasst"]);
    expect(await view("overdue", "fremd")).toEqual([]);
    expect(await read("/api/views/counts")).toMatchObject({ overdue: 1, today: 1, planned: 3 });
  });

  it("makes a task overdue once it is missed, whatever the due date says", async () => {
    const task = await create({
      due: { date: inDays(5), time: null },
      deadline: inDays(-1),
    });
    expect(await view("overdue")).toEqual(["Angebot"]);
    await change("anna", task.id, { done: true }).expect(200);
    expect(await view("overdue")).toEqual([]);
  });

  it("suggests a task for „Mein Tag“ from the day before the deadline", async () => {
    await create({ title: "Morgen", deadline: inDays(1), due: { date: inDays(3), time: null } });
    await create({ title: "Übermorgen", deadline: inDays(2) });
    const { suggestions } = (await read("/api/my-day")) as {
      suggestions: { title: string; reason: string }[];
    };
    expect(suggestions.map((entry) => [entry.title, entry.reason])).toEqual([
      ["Morgen", "deadline"],
    ]);
  });

  it("keeps its distance to the due date in the next task of a series", async () => {
    const task = await create({
      due: { date: "2030-03-04", time: null },
      deadline: "2030-03-06",
    });
    await change("anna", task.id, {
      recurrence: { unit: "WEEK", interval: 1, weekdays: [1], mode: "SCHEDULE" },
    }).expect(200);
    await change("anna", task.id, { done: true }).expect(200);
    const next = await t.prisma.task.findFirst({ where: { seriesId: task.id, done: false } });
    expect(next?.dueDate?.toISOString().slice(0, 10)).toBe("2030-03-11");
    expect(next?.deadline?.toISOString().slice(0, 10)).toBe("2030-03-13");
  });

  it("goes along into copy, template and export", async () => {
    await create({ deadline: inDays(10) });
    const copy = (
      await post(t.app, `/api/projects/${projectId}/copy`)
        .set("Cookie", cookies.anna)
        .send({ name: "Kopie", dueDates: true })
        .expect(201)
    ).body as { id: string };
    const [template] = (
      await post(t.app, "/api/project-templates")
        .set("Cookie", cookies.anna)
        .send({ projectId, name: "Muster" })
        .expect(201)
    ).body as { id: string }[];
    const used = (
      await post(t.app, `/api/project-templates/${template?.id ?? ""}/apply`)
        .set("Cookie", cookies.anna)
        .send({ name: "Neu", start: "2030-05-01" })
        .expect(201)
    ).body as { id: string };
    const deadlines = async (id: string) =>
      ((await read(`/api/projects/${id}/board`)) as { tasks: TaskSummary[] }).tasks.map(
        (task) => task.deadline,
      );
    expect(await deadlines(copy.id)).toEqual([inDays(10)]);
    // The only day of the template is its first day.
    expect(await deadlines(used.id)).toEqual(["2030-05-01"]);
    expect(await read(`/api/projects/${projectId}/export?format=json`)).toMatchObject({
      projects: [{ tasks: [{ deadline: inDays(10) }] }],
    });
  });
});

describe("the notification about a hard deadline (A20)", () => {
  const at = (date: string) => new Date(`${date}T06:00:00.000Z`);
  const told = async (who: Who) =>
    (
      await t.prisma.notification.findMany({
        where: { userId: ids[who], type: "DEADLINE" },
        orderBy: { createdAt: "asc" },
      })
    ).map((entry) => entry.title);

  it("goes to the responsible people on the day before, once", async () => {
    await create({ deadline: "2030-01-16", assigneeIds: [ids.max] });
    const notices = t.app.get(DueNotices);
    await notices.check(at("2030-01-14"));
    expect(await told("max")).toEqual([]);
    await notices.check(at("2030-01-15"));
    await notices.check(at("2030-01-16"));
    await notices.check(at("2030-01-17"));
    expect(await told("max")).toEqual(["Angebot"]);
    expect(await told("anna")).toEqual([]);
  });

  it("comes on the day itself when the day before was missed, and not for a done task", async () => {
    const notices = t.app.get(DueNotices);
    await notices.check(at("2030-01-15"));
    await create({ deadline: "2030-01-16" });
    const done = await create({ title: "Schon fertig", deadline: "2030-01-16" });
    await change("anna", done.id, { done: true }).expect(200);
    await notices.check(at("2030-01-16"));
    expect(await told("anna")).toEqual(["Angebot"]);
  });
});

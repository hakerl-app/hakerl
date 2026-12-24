import {
  MY_DAY_LIMIT,
  MY_DAY_OWN_SUGGESTIONS,
  type MyDayInfo,
  type SidebarCounts,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { MyDayService } from "../src/my-day/my-day.service.js";
import { ViewsService } from "../src/views/views.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// "Mein Tag" (B1, spec 4.3): per user and day a hand-ordered list of references to
// tasks; tasks get in only by adding; at midnight an empty list begins; suggestions.
// Cast: Anna owns a private project that Max reads and Tom edits; Tom owns a team project;
// Fremd owns a private project nobody else sees; Chef is the admin.
// "Now" is Thursday 26 November 2026, 11:00 in Vienna, unless a test says otherwise.

const NOW = new Date("2026-11-26T10:00:00.000Z");
const TODAY = "2026-11-26";

let t: TestApp;
let myDay: MyDayService;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;

beforeAll(async () => {
  t = await createTestApp();
  myDay = t.app.get(MyDayService);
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

const OWNER: Record<keyof typeof projects, Who> = {
  private: "anna",
  team: "tom",
  foreign: "fremd",
};

async function task(project: keyof typeof projects, title: string, extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projects[project]}/tasks`)
    .set("Cookie", cookies[OWNER[project]])
    .send({ title, ...extra })
    .expect(201);
  return response.body.id as string;
}

const actor = (who: Who, timezone = "Europe/Vienna") => ({ id: ids[who], timezone });
const due = (date: string, time: string | null = null) => ({ due: { date, time } });
const titles = (info: MyDayInfo) => info.tasks.map((entry) => entry.title);
const suggested = (info: MyDayInfo) =>
  info.suggestions.map((entry) => `${entry.title} (${entry.reason})`);

/** The list as the API gives it right now, on the real clock. */
async function listOf(who: Who): Promise<MyDayInfo> {
  return (await get(t.app, "/api/my-day").set("Cookie", cookies[who]).expect(200))
    .body as MyDayInfo;
}
const add = (who: Who, taskId: string) =>
  post(t.app, "/api/my-day").set("Cookie", cookies[who]).send({ taskId });
const remove = (who: Who, taskId: string) =>
  del(t.app, `/api/my-day/${taskId}`).set("Cookie", cookies[who]);
const order = (who: Who, taskIds: string[]) =>
  put(t.app, "/api/my-day/order").set("Cookie", cookies[who]).send({ taskIds });

describe("the list of a day (B1, SPEC 4.3)", () => {
  it("starts empty and takes a task only when it is added", async () => {
    // Due today, starred, assigned: still nothing gets on the list by itself.
    const router = await task("private", "Router tauschen", {
      ...due(TODAY),
      starred: true,
      assigneeIds: [ids.anna],
      priority: "HIGH",
    });
    const before = await myDay.get(actor("anna"), NOW);
    expect(before).toMatchObject({ day: TODAY, tasks: [] });

    const after = await myDay.add(actor("anna"), router, NOW);
    expect(after.tasks).toMatchObject([
      { id: router, title: "Router tauschen", projectName: "Kunden-Onboarding", role: "OWNER" },
    ]);
    // On the list, it is no suggestion any more.
    expect(after.suggestions).toEqual([]);
  });

  it("keeps the order of adding, and one line per task", async () => {
    const first = await task("private", "Erste");
    const second = await task("team", "Zweite");
    await add("anna", first).expect(200);
    await add("anna", second).expect(200);
    const again = await add("anna", first).expect(200);
    expect(titles(again.body as MyDayInfo)).toEqual(["Erste", "Zweite"]);
    expect(await t.prisma.myDayEntry.count()).toBe(2);
  });

  it("adds a task once when two requests come at the same moment", async () => {
    const id = await task("private", "Doppelt");
    const answers = await Promise.all([add("anna", id), add("anna", id), add("anna", id)]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
    expect(titles(await listOf("anna"))).toEqual(["Doppelt"]);
  });

  it("is ordered by hand", async () => {
    const [a, b, c, d] = [
      await task("private", "A"),
      await task("private", "B"),
      await task("private", "C"),
      await task("private", "D"),
    ];
    for (const id of [a, b, c, d]) await add("anna", id).expect(200);

    const reversed = await order("anna", [d, c, b, a]).expect(200);
    expect(titles(reversed.body as MyDayInfo)).toEqual(["D", "C", "B", "A"]);
    // Only some are named: they come first, the others keep their order behind them.
    const partly = await order("anna", [a, c]).expect(200);
    expect(titles(partly.body as MyDayInfo)).toEqual(["A", "C", "D", "B"]);
    // An id that is not on the list, and one named twice, change nothing.
    const stranger = await task("private", "Nicht auf der Liste");
    const odd = await order("anna", [b, stranger, b]).expect(200);
    expect(titles(odd.body as MyDayInfo)).toEqual(["B", "A", "C", "D"]);
    // A new task goes to the end of the order set by hand.
    await add("anna", stranger).expect(200);
    expect(titles(await listOf("anna"))).toEqual(["B", "A", "C", "D", "Nicht auf der Liste"]);
  });

  it("lets go of a task; the task itself stays", async () => {
    const id = await task("private", "Bleibt als Aufgabe");
    await add("anna", id).expect(200);
    const gone = await remove("anna", id).expect(200);
    expect(titles(gone.body as MyDayInfo)).toEqual([]);
    await get(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).expect(200);
    // Taking off what is not on the list is no error.
    await remove("anna", id).expect(200);
  });

  it("keeps a task that is checked off until the day ends", async () => {
    const id = await task("private", "Heute erledigt");
    await myDay.add(actor("anna"), id, NOW);
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    expect((await myDay.get(actor("anna"), NOW)).tasks).toMatchObject([{ id, done: true }]);
  });

  it("holds a limited number of tasks", async () => {
    const day = new Date(`${TODAY}T00:00:00.000Z`);
    // Copies of one task, written at once: only their number matters here.
    const first = await t.prisma.task.findUniqueOrThrow({
      where: { id: await task("private", "Nr. 0") },
      select: { projectId: true, columnId: true, creatorId: true },
    });
    const copies = await t.prisma.task.createManyAndReturn({
      data: Array.from({ length: MY_DAY_LIMIT }, (_, index) => ({
        ...first,
        title: `Nr. ${String(index + 1)}`,
        position: index + 1,
      })),
      select: { id: true },
    });
    const filler = copies.map(({ id }) => id);
    await t.prisma.myDayEntry.createMany({
      data: filler.map((taskId, position) => ({ userId: ids.anna, day, taskId, position })),
    });
    const oneMore = await task("private", "Eine zu viel");
    await expect(myDay.add(actor("anna"), oneMore, NOW)).rejects.toMatchObject({
      response: { statusCode: 400, code: "MY_DAY_FULL" },
    });
    // What is on the list can still be "added" again without an error.
    await expect(myDay.add(actor("anna"), filler[0] ?? "", NOW)).resolves.toBeDefined();
  });
});

describe("a new day (B1, SPEC 4.3)", () => {
  // One minute before and one minute after midnight in Vienna (UTC+1 in November).
  const lateEvening = new Date("2026-11-26T22:59:00.000Z");
  const afterMidnight = new Date("2026-11-26T23:01:00.000Z");

  it("begins with an empty list at midnight on the clocks of the user", async () => {
    const id = await task("private", "Von gestern");
    const evening = await myDay.add(actor("anna"), id, lateEvening);
    expect(evening).toMatchObject({ day: "2026-11-26", tasks: [{ id }] });

    const morning = await myDay.get(actor("anna"), afterMidnight);
    expect(morning).toMatchObject({ day: "2026-11-27", tasks: [] });
    // Nothing was thrown away: the list of the day before is still there.
    expect(titles(await myDay.get(actor("anna"), lateEvening))).toEqual(["Von gestern"]);
  });

  it("goes by the time zone of the user", async () => {
    const id = await task("team", "Für beide");
    // 11:00 in Vienna is 19:00 in Tokyo on the same day; at 23:01 UTC it is the 27th in both.
    await myDay.add(actor("anna"), id, lateEvening);
    await myDay.add(actor("tom", "Asia/Tokyo"), id, lateEvening);
    // For Tom in Tokyo 22:59 UTC is already 07:59 on the 27th.
    expect(await myDay.get(actor("tom", "Asia/Tokyo"), lateEvening)).toMatchObject({
      day: "2026-11-27",
      tasks: [{ id }],
    });
    expect(await myDay.get(actor("anna"), lateEvening)).toMatchObject({
      day: "2026-11-26",
      tasks: [{ id }],
    });
    // For somebody in New York it is still the 26th after midnight in Vienna.
    expect(await myDay.get(actor("anna", "America/New_York"), afterMidnight)).toMatchObject({
      day: "2026-11-26",
      tasks: [{ id }],
    });
  });

  it("suggests what was on the list the day before and is still open", async () => {
    const open = await task("private", "Noch offen");
    const done = await task("private", "Schon erledigt");
    await myDay.add(actor("anna"), open, lateEvening);
    await myDay.add(actor("anna"), done, lateEvening);
    await patch(t.app, `/api/tasks/${done}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);

    const morning = await myDay.get(actor("anna"), afterMidnight);
    expect(morning.tasks).toEqual([]);
    expect(suggested(morning)).toEqual(["Noch offen (lastList)"]);
    // Taken over, it is on the new list and no suggestion any more.
    const taken = await myDay.add(actor("anna"), open, afterMidnight);
    expect(titles(taken)).toEqual(["Noch offen"]);
    expect(taken.suggestions).toEqual([]);
  });

  it("looks back over a weekend, but not for ever", async () => {
    const friday = await task("private", "Vom Freitag");
    const older = await task("private", "Von früher");
    // Friday 20 November; an older list from Wednesday 18 November.
    await myDay.add(actor("anna"), older, new Date("2026-11-18T10:00:00.000Z"));
    await myDay.add(actor("anna"), friday, new Date("2026-11-20T10:00:00.000Z"));

    // Monday: the last list is Friday's, not Wednesday's.
    const monday = await myDay.get(actor("anna"), new Date("2026-11-23T08:00:00.000Z"));
    expect(suggested(monday)).toEqual(["Vom Freitag (lastList)"]);
    // Seven days after Friday is the last day it counts.
    const lastDay = await myDay.get(actor("anna"), new Date("2026-11-27T08:00:00.000Z"));
    expect(suggested(lastDay)).toEqual(["Vom Freitag (lastList)"]);
    const tooLate = await myDay.get(actor("anna"), new Date("2026-11-28T08:00:00.000Z"));
    expect(tooLate.suggestions).toEqual([]);
  });
});

describe("suggestions (B1, SPEC 4.3)", () => {
  it("are: due today, overdue, on the last list, assigned with high priority", async () => {
    await task("private", "Heute fällig", due(TODAY));
    await task("team", "Überfällig", due("2026-11-20"));
    const last = await task("private", "Von gestern");
    await myDay.add(actor("anna"), last, new Date("2026-11-25T10:00:00.000Z"));
    await task("private", "Dringend für mich", { assigneeIds: [ids.anna], priority: "HIGH" });
    // Not suggested: no date and no high priority, somebody else's, or far in the future.
    await task("private", "Mittel für mich", { assigneeIds: [ids.anna], priority: "MEDIUM" });
    await task("private", "Dringend für Tom", { assigneeIds: [ids.tom], priority: "HIGH" });
    await task("private", "Nächste Woche", due("2026-12-03"));
    await task("private", "Ohne alles");

    expect(suggested(await myDay.get(actor("anna"), NOW))).toEqual([
      "Heute fällig (dueToday)",
      "Überfällig (overdue)",
      "Von gestern (lastList)",
      "Dringend für mich (assigned)",
    ]);
  });

  it("end with the own tasks without a due date, newest first (V71)", async () => {
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body as {
      id: string;
    };
    const own = async (title: string, more: object = {}) =>
      (
        await post(t.app, `/api/projects/${inbox.id}/tasks`)
          .set("Cookie", cookies.anna)
          .send({ title, ...more })
          .expect(201)
      ).body as { id: string };
    for (let index = 1; index <= MY_DAY_OWN_SUGGESTIONS; index += 1) await own(`Notiz ${index}`);
    // With a date it comes on its day; what is done needs no day any more.
    await own("Nächste Woche", due("2026-12-03"));
    const done = await own("Erledigt");
    await patch(t.app, `/api/tasks/${done.id}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    const newest = await own("Neueste Notiz");
    await task("private", "Heute fällig", due(TODAY));

    const list = suggested(await myDay.get(actor("anna"), NOW));
    expect(list.slice(0, 2)).toEqual(["Heute fällig (dueToday)", "Neueste Notiz (noDate)"]);
    // At most ten of them: the oldest one is left out.
    expect(list).toHaveLength(1 + MY_DAY_OWN_SUGGESTIONS);
    expect(list).not.toContain("Notiz 1 (noDate)");
    // Taken over, it is a suggestion no more. Nobody else is offered the own tasks of Anna.
    const taken = await myDay.add(actor("anna"), newest.id, NOW);
    expect(suggested(taken)).not.toContain("Neueste Notiz (noDate)");
    for (const who of ["max", "chef", "fremd"] as const) {
      expect(suggested(await myDay.get(actor(who), NOW)).join()).not.toMatch(/Notiz/);
    }
  });

  it("name each task once, for its first reason", async () => {
    const id = await task("private", "Alles auf einmal", {
      ...due(TODAY),
      assigneeIds: [ids.anna],
      priority: "HIGH",
    });
    await myDay.add(actor("anna"), id, new Date("2026-11-25T10:00:00.000Z"));
    expect(suggested(await myDay.get(actor("anna"), NOW))).toEqual(["Alles auf einmal (dueToday)"]);
  });

  it("leave out what is done, archived or in the trash", async () => {
    const done = await task("private", "Erledigt", due(TODAY));
    const archived = await task("private", "Archiviert", due(TODAY));
    const trashed = await task("private", "Gelöscht", due(TODAY));
    const change = (id: string, changes: object) =>
      patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).send(changes).expect(200);
    await change(done, { done: true });
    await change(archived, { done: true, archived: true });
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    expect((await myDay.get(actor("anna"), NOW)).suggestions).toEqual([]);
  });

  it("never name a task from a project without access (SPEC 4.1)", async () => {
    await task("foreign", "Geheim und heute fällig", due(TODAY));
    await task("foreign", "Geheim und überfällig", due("2026-11-01"));
    await task("private", "Sichtbar", due(TODAY));
    for (const who of ["anna", "max", "tom"] as const) {
      expect(suggested(await myDay.get(actor(who), NOW))).toEqual(["Sichtbar (dueToday)"]);
    }
    // The admin has no share in either private project.
    expect((await myDay.get(actor("chef"), NOW)).suggestions).toEqual([]);
    expect(suggested(await myDay.get(actor("fremd"), NOW))).toEqual([
      "Geheim und heute fällig (dueToday)",
      "Geheim und überfällig (overdue)",
    ]);
  });
});

describe("rights (B1, SPEC 4.1)", () => {
  it("gives everybody their own list", async () => {
    const shared = await task("team", "Für alle sichtbar");
    await add("anna", shared).expect(200);
    expect(titles(await listOf("anna"))).toEqual(["Für alle sichtbar"]);
    for (const who of ["max", "tom", "fremd", "chef"] as const) {
      expect((await listOf(who)).tasks).toEqual([]);
    }
    // Somebody else's requests work on their own list only.
    await remove("tom", shared).expect(200);
    await order("tom", [shared]).expect(200);
    expect(titles(await listOf("anna"))).toEqual(["Für alle sichtbar"]);
  });

  it("lets a reader plan a task, with the role they have", async () => {
    const id = await task("private", "Nur lesbar für Max");
    const added = await add("max", id).expect(200);
    expect((added.body as MyDayInfo).tasks).toMatchObject([{ id, role: "READ" }]);
  });

  it("refuses a task the user cannot see, like one that does not exist", async () => {
    const secret = await task("foreign", "Geheim");
    for (const who of ["anna", "max", "tom", "chef"] as const) {
      const answer = await add(who, secret).expect(404);
      expect(answer.body.code).toBe("NOT_FOUND");
    }
    await add("anna", "018f0000-0000-7000-8000-00000000dead").expect(404);
    expect(await t.prisma.myDayEntry.count()).toBe(0);
    // Tasks in the trash cannot be planned either.
    const trashed = await task("private", "Im Papierkorb");
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    await add("anna", trashed).expect(404);
  });

  it("hides a line while its task is out of reach, and shows it again after", async () => {
    const id = await task("private", "Geteilt mit Max");
    await add("max", id).expect(200);
    const shareWith = (users: object[]) =>
      put(t.app, `/api/projects/${projects.private}/shares`)
        .set("Cookie", cookies.anna)
        .send({ users })
        .expect(200);

    await shareWith([{ userId: ids.tom, role: "EDIT" }]);
    expect((await listOf("max")).tasks).toEqual([]);
    await shareWith([
      { userId: ids.tom, role: "EDIT" },
      { userId: ids.max, role: "READ" },
    ]);
    expect(titles(await listOf("max"))).toEqual(["Geteilt mit Max"]);

    await del(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).expect(204);
    expect((await listOf("max")).tasks).toEqual([]);
    await post(t.app, `/api/tasks/${id}/restore`).set("Cookie", cookies.anna).expect(200);
    expect(titles(await listOf("max"))).toEqual(["Geteilt mit Max"]);
  });

  it("needs a session and sound input", async () => {
    const id = await task("private", "Aufgabe");
    await get(t.app, "/api/my-day").expect(401);
    await post(t.app, "/api/my-day").send({ taskId: id }).expect(401);
    await put(t.app, "/api/my-day/order")
      .send({ taskIds: [id] })
      .expect(401);
    await del(t.app, `/api/my-day/${id}`).expect(401);

    await add("anna", "keine-id").expect(400);
    await post(t.app, "/api/my-day")
      .set("Cookie", cookies.anna)
      .send({ taskId: id, day: "2026-01-01" })
      .expect(400);
    await order("anna", ["keine-id"]).expect(400);
    await put(t.app, "/api/my-day/order").set("Cookie", cookies.anna).send({}).expect(400);
    await del(t.app, "/api/my-day/keine-id").set("Cookie", cookies.anna).expect(400);
  });
});

describe("the schedule of the day (B14)", () => {
  const time = (who: Who, taskId: string, body: object) =>
    put(t.app, `/api/my-day/${taskId}/time`).set("Cookie", cookies[who]).send(body);

  it("gives a task of today a time, changes it and takes it away", async () => {
    const late = await task("private", "Spät");
    const early = await task("private", "Früh");
    await add("anna", late).expect(200);
    await add("anna", early).expect(200);
    await time("anna", late, { start: 840, minutes: 60 }).expect(200);
    const planned = await time("anna", early, { start: 540, minutes: 30 }).expect(200);
    // Earliest first; the order set by hand stays as it is.
    expect(planned.body.schedule).toEqual([
      { taskId: early, start: 540, minutes: 30 },
      { taskId: late, start: 840, minutes: 60 },
    ]);
    expect(titles(planned.body as MyDayInfo)).toEqual(["Spät", "Früh"]);
    const freed = await del(t.app, `/api/my-day/${early}/time`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(freed.body.schedule).toHaveLength(1);
    expect(freed.body.tasks).toHaveLength(2);
    await remove("anna", late).expect(200);
    await add("anna", late).expect(200);
    expect((await listOf("anna")).schedule).toEqual([]);
  });

  it("belongs to one person and to one day", async () => {
    const shared = await task("private", "Gemeinsam");
    await myDay.add(actor("anna"), shared, NOW);
    await myDay.add(actor("tom"), shared, NOW);
    await myDay.schedule(actor("anna"), shared, { start: 0, minutes: 15 }, NOW);
    expect((await myDay.get(actor("tom"), NOW)).schedule).toEqual([]);
    const tomorrow = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    await myDay.add(actor("anna"), shared, tomorrow);
    expect((await myDay.get(actor("anna"), tomorrow)).schedule).toEqual([]);
    expect((await myDay.get(actor("anna"), NOW)).schedule).toHaveLength(1);
  });

  it("refuses what is not on the list, not visible or not a time of this day", async () => {
    const id = await task("private", "Router");
    await time("anna", id, { start: 540, minutes: 30 }).expect(404);
    await add("anna", id).expect(200);
    for (const body of [
      { start: 541, minutes: 30 },
      { start: 540, minutes: 20 },
      { start: -15, minutes: 30 },
      { start: 540, minutes: 0 },
      { start: 540, minutes: 735 },
      { start: 1425, minutes: 30 },
      { start: 540 },
    ]) {
      await time("anna", id, body).expect(400);
    }
    await time("anna", id, { start: 1410, minutes: 30 }).expect(200);
    await time("fremd", id, { start: 540, minutes: 30 }).expect(404);
    await del(t.app, `/api/my-day/${id}/time`).set("Cookie", cookies.fremd).expect(404);
    await put(t.app, `/api/my-day/${id}/time`).send({ start: 540, minutes: 30 }).expect(401);
  });
});

describe("the counter of the sidebar (B1)", () => {
  it("counts the open tasks on today's list", async () => {
    const views = t.app.get(ViewsService);
    const open = await task("private", "Offen");
    const done = await task("private", "Erledigt");
    const yesterday = await task("private", "Gestern");
    await myDay.add(actor("anna"), open, NOW);
    await myDay.add(actor("anna"), done, NOW);
    await myDay.add(actor("anna"), yesterday, new Date("2026-11-25T10:00:00.000Z"));
    await patch(t.app, `/api/tasks/${done}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);

    expect((await views.counts(actor("anna"), NOW)).myDay).toBe(1);
    expect((await views.counts(actor("tom"), NOW)).myDay).toBe(0);
    const counts = (await get(t.app, "/api/views/counts").set("Cookie", cookies.anna).expect(200))
      .body as SidebarCounts;
    expect(counts).toHaveProperty("myDay");
  });
});

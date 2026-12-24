import type { SidebarCounts, ViewId, ViewTask } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ViewsService } from "../src/views/views.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The fixed views (B2, spec 4.3) are queries over all accessible projects (4.1).
// Cast: Anna owns a private project that Max reads and Tom edits; Tom owns a team project;
// Fremd owns a private project nobody else sees; Chef is the admin.
// "Now" is Thursday 26 November 2026, 11:00 in Vienna.

const NOW = new Date("2026-11-26T10:00:00.000Z");

let t: TestApp;
let views: ViewsService;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;

beforeAll(async () => {
  t = await createTestApp();
  views = t.app.get(ViewsService);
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
const titles = async (who: Who, view: ViewId, timezone?: string) =>
  (await views.list(actor(who, timezone), view, NOW)).map((entry) => entry.title);
const due = (date: string, time: string | null = null) => ({ due: { date, time } });

describe("what the views contain (B2, SPEC 4.3)", () => {
  it("Heute: open tasks due today on the user's own calendar", async () => {
    await task("private", "Heute ohne Uhrzeit", due("2026-11-26"));
    await task("private", "Heute 23:30", due("2026-11-26", "23:30"));
    await task("private", "Heute früh, schon vorbei", due("2026-11-26", "09:00"));
    await task("private", "Gestern", due("2026-11-25"));
    await task("private", "Morgen", due("2026-11-27"));
    await task("private", "Ohne Fälligkeit");
    expect(await titles("anna", "today")).toEqual([
      "Heute ohne Uhrzeit",
      "Heute früh, schon vorbei",
      "Heute 23:30",
    ]);
    // In Tokyo it is 19:00 on the 26th; 23:30 in Vienna is 07:30 on the 27th there.
    expect(await titles("anna", "today", "Asia/Tokyo")).toEqual([
      "Heute ohne Uhrzeit",
      "Heute früh, schon vorbei",
    ]);
  });

  it("Überfällig: from the day after the due date; with a time, from that time on", async () => {
    await task("private", "Gestern", due("2026-11-25"));
    await task("private", "Vor einem Monat 08:00", due("2026-10-26", "08:00"));
    await task("private", "Heute früh, schon vorbei", due("2026-11-26", "09:00"));
    await task("private", "Heute ohne Uhrzeit", due("2026-11-26"));
    await task("private", "Heute 23:30", due("2026-11-26", "23:30"));
    await task("private", "Morgen", due("2026-11-27"));
    expect(await titles("anna", "overdue")).toEqual([
      "Vor einem Monat 08:00",
      "Gestern",
      "Heute früh, schon vorbei",
    ]);
    // In Kiritimati (UTC+14) it is already the 27th: today's task without a time is overdue.
    expect(await titles("anna", "overdue", "Pacific/Kiritimati")).toEqual([
      "Vor einem Monat 08:00",
      "Gestern",
      "Heute ohne Uhrzeit",
      "Heute früh, schon vorbei",
    ]);
  });

  it("Geplant: everything with a due date, earliest first, a day's untimed tasks first", async () => {
    await task("private", "Nächste Woche", due("2026-12-03"));
    await task("private", "Heute 14:00", due("2026-11-26", "14:00"));
    await task("private", "Ohne Fälligkeit");
    await task("private", "Heute ohne Uhrzeit", due("2026-11-26"));
    await task("private", "Gestern", due("2026-11-25"));
    await task("private", "Heute 09:00", due("2026-11-26", "09:00"));
    expect(await titles("anna", "planned")).toEqual([
      "Gestern",
      "Heute ohne Uhrzeit",
      "Heute 09:00",
      "Heute 14:00",
      "Nächste Woche",
    ]);
  });

  it("Wichtig: tasks with the star", async () => {
    await task("private", "Mit Stern", { starred: true });
    await task("private", "Ohne Stern");
    await task("team", "Stern im Teamprojekt", { starred: true, ...due("2026-12-01") });
    // With a due date first, then the rest.
    expect(await titles("anna", "important")).toEqual(["Stern im Teamprojekt", "Mit Stern"]);
  });

  it("Mir zugewiesen: tasks the user is responsible for", async () => {
    await task("private", "Für Tom", { assigneeIds: [ids.tom] });
    await task("private", "Für Anna und Tom", { assigneeIds: [ids.anna, ids.tom] });
    await task("private", "Für niemanden");
    expect(await titles("anna", "assigned")).toEqual(["Für Anna und Tom"]);
    expect((await titles("tom", "assigned")).sort()).toEqual(["Für Anna und Tom", "Für Tom"]);
    expect(await titles("max", "assigned")).toEqual([]);
  });

  it("leaves out what is done, archived or in the trash", async () => {
    const done = await task("private", "Erledigt", { starred: true, ...due("2026-11-26") });
    const archived = await task("private", "Archiviert", { starred: true, ...due("2026-11-25") });
    const trashed = await task("private", "Gelöscht", { starred: true, ...due("2026-11-25") });
    await task("private", "Offen", { starred: true, ...due("2026-11-25") });
    const change = (id: string, changes: object) =>
      patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).send(changes).expect(200);
    await change(done, { done: true });
    await change(archived, { done: true, archived: true });
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    for (const view of ["planned", "important", "overdue"] as const) {
      expect(await titles("anna", view)).toEqual(["Offen"]);
    }
    expect(await titles("anna", "today")).toEqual([]);
  });
});

describe("views never show tasks from projects without access (SPEC 4.1)", () => {
  beforeEach(async () => {
    const everything = { starred: true, ...due("2026-11-25") };
    await task("private", "Privat von Anna", { ...everything, assigneeIds: [ids.tom] });
    await task("team", "Im Teamprojekt", everything);
    await task("foreign", "Geheim von Fremd", { ...everything, assigneeIds: [ids.fremd] });
  });

  it("shows each person exactly the projects they can see, with their role there", async () => {
    const seen = async (who: Who) =>
      Object.fromEntries(
        (await views.list(actor(who), "planned", NOW)).map((entry) => [
          entry.title,
          `${entry.projectName}: ${entry.role}`,
        ]),
      );
    expect(await seen("anna")).toEqual({
      "Privat von Anna": "Kunden-Onboarding: OWNER",
      "Im Teamprojekt": "Intern: EDIT",
    });
    expect(await seen("max")).toEqual({
      "Privat von Anna": "Kunden-Onboarding: READ",
      "Im Teamprojekt": "Intern: EDIT",
    });
    expect(await seen("fremd")).toEqual({
      "Geheim von Fremd": "Geheim: OWNER",
      "Im Teamprojekt": "Intern: EDIT",
    });
    // The admin has no insight into private projects of others.
    expect(await seen("chef")).toEqual({ "Im Teamprojekt": "Intern: EDIT" });
  });

  it("holds for every view and for the counters", async () => {
    for (const view of ["today", "planned", "important", "assigned", "overdue"] as const) {
      for (const who of ["anna", "max", "tom", "chef"] as const) {
        expect(await titles(who, view)).not.toContain("Geheim von Fremd");
      }
    }
    expect(await views.counts(actor("chef"), NOW)).toEqual({
      today: 0,
      planned: 1,
      important: 1,
      assigned: 0,
      overdue: 1,
      inbox: 0,
      myDay: 0,
    });
    expect(await views.counts(actor("tom"), NOW)).toEqual({
      today: 0,
      planned: 2,
      important: 2,
      assigned: 1,
      overdue: 2,
      inbox: 0,
      myDay: 0,
    });
  });

  it("drops a project from the views when the share is taken away", async () => {
    expect(await titles("max", "planned")).toContain("Privat von Anna");
    await put(t.app, `/api/projects/${projects.private}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [] })
      .expect(200);
    expect(await titles("max", "planned")).toEqual(["Im Teamprojekt"]);
    // Tom is still assigned to the task, but can no longer see it.
    expect(await titles("tom", "assigned")).toEqual([]);
  });
});

describe("the views over HTTP (B2)", () => {
  it("answers with the tasks and with counters that match", async () => {
    await task("private", "Mit Stern", { starred: true, assigneeIds: [ids.anna] });
    await task("private", "Längst fällig", due("2020-01-01"));
    const list = async (view: string) =>
      (await get(t.app, `/api/views/${view}`).set("Cookie", cookies.anna).expect(200))
        .body as ViewTask[];
    expect((await list("important")).map((entry) => entry.title)).toEqual(["Mit Stern"]);
    expect(await list("overdue")).toMatchObject([
      { title: "Längst fällig", projectName: "Kunden-Onboarding", role: "OWNER" },
    ]);
    const counts = (await get(t.app, "/api/views/counts").set("Cookie", cookies.anna).expect(200))
      .body as SidebarCounts;
    expect(counts).toEqual({
      today: 0,
      planned: 1,
      important: 1,
      assigned: 1,
      overdue: 1,
      inbox: 0,
      myDay: 0,
    });
    // A stranger gets empty views, not an error and not the tasks.
    expect(
      (await get(t.app, "/api/views/planned").set("Cookie", cookies.fremd).expect(200)).body,
    ).toEqual([]);
  });

  it("knows only the five views and needs a session", async () => {
    await get(t.app, "/api/views/everything").set("Cookie", cookies.anna).expect(404);
    await get(t.app, "/api/views/planned").expect(401);
    await get(t.app, "/api/views/counts").expect(401);
  });
});

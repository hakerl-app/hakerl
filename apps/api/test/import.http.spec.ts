import {
  addDays,
  API_TOKEN_PREFIX,
  CSRF_HEADER,
  dateInZone,
  type ImportPreview,
  type ProjectInfo,
} from "@hakerl/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { hashSessionToken, newSessionToken } from "../src/auth/session-cookie.js";
import { ImportService } from "../src/import/import.service.js";
import { DueNotices } from "../src/notifications/due-notices.js";
import { createTestApp, patch, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";
import { xlsx } from "./import-files.js";

// Import of a project (F3, spec 4.13, plan step 11): the preview
// makes nothing; the import makes a project of the user in one transaction, reuses labels,
// makes responsible only who has access, and tells nobody.

let t: TestApp;
let anna: string;
let annaId: string;
let maxId: string;

const TODAY = dateInZone(new Date(), "Europe/Vienna");
const inDays = (days: number) => addDays(TODAY, days);
const german = (date: string) => {
  const [year, month, day] = date.split("-");
  return `${day ?? ""}.${month ?? ""}.${year ?? ""}`;
};

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  maxId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  await t.createUser({ email: "max2@example.com", name: "Doppelt Name" });
  await t.createUser({ email: "max3@example.com", name: "Doppelt Name" });
  anna = await t.login("anna@example.com");
  await t.prisma.label.create({ data: { name: "Recht", color: "rot" } });
});

afterAll(async () => {
  await t.close();
});

function planner() {
  return xlsx([
    ["Planname", "Kunden-Onboarding"],
    [],
    [
      "Aufgabenname",
      "Bucketname",
      "Fortschritt",
      "Priorität",
      "Zugewiesen an",
      "Fälligkeitsdatum",
      "Checklistenelemente",
      "Bezeichnungen",
      "Beschreibung",
    ],
    [
      "Vertrag prüfen",
      "Offen",
      "Nicht begonnen",
      "Dringend",
      "Anna Kern;Max Steiner;Doppelt Name;Niemand",
      german(inDays(-3)),
      "Seite 1;Seite 2",
      "recht;Neu",
      "Erst lesen",
    ],
    ["Kick-off", "Offen", "Abgeschlossen", "Mittel", null, german(inDays(-10)), null, null, null],
    [
      "Später",
      "In Arbeit",
      "In Bearbeitung",
      null,
      "max@example.com",
      german(inDays(30)),
      null,
      null,
      null,
    ],
  ]);
}

const trello = {
  name: "Website",
  prefs: { background: "green" },
  lists: [{ id: "l1", name: "Zu tun", pos: 1 }],
  labels: [{ id: "b1", name: "", color: "purple" }],
  members: [{ id: "m1", fullName: "Anna Kern" }],
  cards: [
    {
      id: "c1",
      name: "Startseite",
      idList: "l1",
      due: `${inDays(5)}T08:00:00.000Z`,
      idLabels: ["b1"],
      idMembers: ["m1"],
      attachments: [{ name: "Figma", url: "https://figma.com/file/x" }],
    },
  ],
  actions: [
    {
      type: "commentCard",
      date: "2026-06-01T10:00:00.000Z",
      data: { text: "Bitte bis Freitag", card: { id: "c1" } },
      memberCreator: { fullName: "Max Steiner" },
    },
  ],
};

/** A request with the file as the body, as the browser sends it. */
const send = (path: string, body: Buffer, cookie = anna, type = "application/octet-stream") =>
  request(t.app.getHttpServer())
    .post(path)
    .set(CSRF_HEADER, "1")
    .set(
      "X-Forwarded-For",
      `10.1.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`,
    )
    .set("Cookie", cookie)
    .set("Content-Type", type)
    .send(body);

describe("the preview of an import (F3)", () => {
  it("shows what would come, for the visibility chosen, and makes nothing", async () => {
    const preview = (
      await send("/api/import/preview?source=planner&file=Export.xlsx", planner()).expect(200)
    ).body as ImportPreview;
    expect(preview).toMatchObject({
      source: "planner",
      name: "Kunden-Onboarding",
      columns: ["Offen", "In Arbeit"],
      counts: { tasks: 3, done: 1, subtasks: 2, comments: 0, links: 0 },
      labels: { reused: ["recht"], created: ["Neu"] },
      people: {
        assigned: ["Anna Kern"],
        noAccess: ["Max Steiner"],
        unknown: ["Doppelt Name", "Niemand"],
      },
    });
    const team = (
      await send("/api/import/preview?source=planner&visibility=TEAM", planner()).expect(200)
    ).body as ImportPreview;
    expect(team.people).toMatchObject({ assigned: ["Anna Kern", "Max Steiner"], noAccess: [] });
    expect(await t.prisma.project.count({ where: { kind: "PROJECT" } })).toBe(0);
    expect(await t.prisma.label.count()).toBe(1);
  });

  it("refuses without a session, as JSON, too large, and what is no such file", async () => {
    await request(t.app.getHttpServer())
      .post("/api/import/preview?source=planner")
      .set(CSRF_HEADER, "1")
      .set("Content-Type", "application/octet-stream")
      .send(planner())
      .expect(401);
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    await t.prisma.apiToken.create({
      data: {
        userId: annaId,
        name: "Skript",
        tokenHash: hashSessionToken(secret),
        hint: secret.slice(-4),
        readOnly: false,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const token = await request(t.app.getHttpServer())
      .post("/api/import/preview?source=planner")
      .set("Authorization", `Bearer ${secret}`)
      .set("Content-Type", "application/octet-stream")
      .send(planner())
      .expect(403);
    expect(token.body).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    const json = await send(
      "/api/import/preview?source=trello",
      Buffer.from(JSON.stringify(trello)),
      anna,
      "application/json",
    ).expect(415);
    expect(json.body).toMatchObject({ code: "IMPORT_REFUSED", reason: "WRONG_TYPE" });
    const large = await send(
      "/api/import/preview?source=trello",
      Buffer.alloc(10 * 1024 * 1024 + 1, 32),
    ).expect(413);
    expect(large.body).toMatchObject({ code: "IMPORT_REFUSED", reason: "TOO_LARGE" });
    const reason = async (source: string, body: Buffer) =>
      (
        (await send(`/api/import/preview?source=${source}`, body).expect(400)).body as {
          reason: string;
        }
      ).reason;
    expect(await reason("trello", planner())).toBe("FILE_UNREADABLE");
    expect(await reason("planner", Buffer.from(JSON.stringify(trello)))).toBe("FILE_UNREADABLE");
    expect(await reason("trello", Buffer.from('{"name":"x"}'))).toBe("NOT_TRELLO");
    expect(await reason("planner", xlsx([["Name", "Wert"]]))).toBe("NOT_PLANNER");
    await send("/api/import/preview?source=asana", planner()).expect(400);
  });

  it("checks the plan of a reader with the schema before anything is shown or written", async () => {
    // A reader that lets through more than Hakerl takes: the file is refused, nothing made.
    const read = vi
      .spyOn(ImportService.prototype as unknown as { read: () => unknown }, "read")
      .mockReturnValue({
        source: "trello",
        name: "Zu viel",
        columns: ["Offen"],
        tasks: [
          {
            title: "Karte",
            description: "",
            column: 0,
            done: false,
            due: { date: "10000-01-01", time: null },
            start: null,
            priority: "NONE",
            starred: false,
            labels: [],
            people: [],
            subtasks: [],
            comments: [],
            links: [{ url: `https://a.example/${"x".repeat(3000)}`, title: null }],
          },
        ],
        notes: [],
      });
    try {
      for (const path of ["/api/import/preview?source=trello", "/api/import?source=trello"]) {
        const refused = await send(path, Buffer.from(JSON.stringify(trello))).expect(400);
        expect(refused.body).toMatchObject({ code: "IMPORT_REFUSED", reason: "FILE_UNREADABLE" });
      }
    } finally {
      read.mockRestore();
    }
    expect(await t.prisma.project.count({ where: { name: "Zu viel" } })).toBe(0);
  });
});

describe("the import (F3)", () => {
  it("makes a project of the user with columns, tasks, subtasks, labels and people", async () => {
    const project = (
      await send(
        "/api/import?source=planner&name=Onboarding%20Kunde&visibility=PRIVATE",
        planner(),
      ).expect(201)
    ).body as ProjectInfo;
    expect(project).toMatchObject({ name: "Onboarding Kunde", role: "OWNER" });
    const columns = await t.prisma.column.findMany({
      where: { projectId: project.id },
      orderBy: { position: "asc" },
    });
    expect(columns.map((column) => [column.name, column.isDone])).toEqual([
      ["Offen", false],
      ["In Arbeit", false],
      ["Erledigt", true],
    ]);
    const tasks = await t.prisma.task.findMany({
      where: { projectId: project.id },
      include: { subtasks: true, labels: { include: { label: true } }, assignees: true },
      orderBy: { title: "asc" },
    });
    const byTitle = new Map(tasks.map((task) => [task.title, task]));
    const contract = byTitle.get("Vertrag prüfen");
    expect(contract).toMatchObject({
      priority: "HIGH",
      starred: true,
      description: "Erst lesen",
      done: false,
    });
    expect(contract?.subtasks.map((subtask) => subtask.title).sort()).toEqual([
      "Seite 1",
      "Seite 2",
    ]);
    // "recht" is the label "Recht" that was there; "Neu" was made.
    expect(contract?.labels.map((entry) => entry.label.name).sort()).toEqual(["Neu", "Recht"]);
    expect(await t.prisma.label.count()).toBe(2);
    // Private: only Anna herself can be responsible.
    expect(contract?.assignees.map((entry) => entry.userId)).toEqual([annaId]);
    const done = byTitle.get("Kick-off");
    expect(done?.done).toBe(true);
    expect(done?.columnId).toBe(columns[2]?.id);
    expect(byTitle.get("Später")?.assignees).toEqual([]);
    // History, audit log; and nobody is told anything.
    expect(
      await t.prisma.taskEvent.count({ where: { projectId: project.id, kind: "CREATED" } }),
    ).toBe(3);
    const audit = await t.prisma.auditEvent.findFirstOrThrow({ where: { kind: "IMPORTED" } });
    expect(audit).toMatchObject({
      actorId: annaId,
      projectId: project.id,
      details: { source: "planner", tasks: 3 },
    });
    expect(await t.prisma.notification.count()).toBe(0);
  });

  it("makes everybody responsible who is found, in a project for the team", async () => {
    const project = (
      await send("/api/import?source=planner&visibility=TEAM", planner()).expect(201)
    ).body as ProjectInfo;
    expect(project.name).toBe("Kunden-Onboarding");
    const contract = await t.prisma.task.findFirstOrThrow({
      where: { projectId: project.id, title: "Vertrag prüfen" },
      include: { assignees: true },
    });
    expect(contract.assignees.map((entry) => entry.userId).sort()).toEqual([annaId, maxId].sort());
    expect(await t.prisma.notification.count()).toBe(0);
  });

  it("takes a Trello board with its time, comments by the user and links", async () => {
    const project = (
      await send("/api/import?source=trello", Buffer.from(JSON.stringify(trello))).expect(201)
    ).body as ProjectInfo;
    expect(project.name).toBe("Website");
    // The green background is the colour of the project (C15).
    expect(project.color).toBe("gruen");
    const task = await t.prisma.task.findFirstOrThrow({
      where: { projectId: project.id },
      include: {
        comments: true,
        attachments: true,
        labels: { include: { label: true } },
        assignees: true,
      },
    });
    // 08:00 UTC is 09:00 or 10:00 in Vienna, as the season has it.
    expect(task.dueAt?.toISOString()).toBe(`${inDays(5)}T08:00:00.000Z`);
    expect(task.comments).toHaveLength(1);
    expect(task.comments[0]).toMatchObject({
      authorId: annaId,
      body: "Max Steiner, 1.6.2026:\nBitte bis Freitag",
    });
    expect(task.attachments.map((entry) => [entry.kind, entry.name, entry.url])).toEqual([
      ["LINK", "Figma", "https://figma.com/file/x"],
    ]);
    expect(task.labels.map((entry) => [entry.label.name, entry.label.color])).toEqual([
      ["Lila", "violett"],
    ]);
    expect(task.assignees.map((entry) => entry.userId)).toEqual([annaId]);
  });

  it("tells nobody the next morning about what was due already, until the due date changes", async () => {
    const project = (await send("/api/import?source=planner", planner()).expect(201))
      .body as ProjectInfo;
    const overdue = await t.prisma.task.findFirstOrThrow({
      where: { projectId: project.id, title: "Vertrag prüfen" },
    });
    expect(overdue.dueQuiet).toBe(true);
    // The open task due in a month is not quiet.
    expect(
      (await t.prisma.task.findFirstOrThrow({ where: { projectId: project.id, title: "Später" } }))
        .dueQuiet,
    ).toBe(false);
    // The done one was due as well: quiet, so opening it again tells nobody either.
    const done = await t.prisma.task.findFirstOrThrow({
      where: { projectId: project.id, title: "Kick-off" },
    });
    expect(done).toMatchObject({ done: true, dueQuiet: true });
    await patch(t.app, `/api/tasks/${done.id}`)
      .set("Cookie", anna)
      .send({ done: false })
      .expect(200);
    expect((await t.prisma.task.findUniqueOrThrow({ where: { id: done.id } })).dueQuiet).toBe(true);
    const morning = new Date(`${inDays(1)}T08:00:00.000Z`);
    await t.prisma.user.updateMany({ data: { dueNoticedOn: null } });
    expect(await t.app.get(DueNotices).check(morning)).toBe(0);
    // A new due date: the usual messages apply again.
    await patch(t.app, `/api/tasks/${overdue.id}`)
      .set("Cookie", anna)
      .send({ due: { date: inDays(-1), time: null } })
      .expect(200);
    expect((await t.prisma.task.findUniqueOrThrow({ where: { id: overdue.id } })).dueQuiet).toBe(
      false,
    );
    await t.prisma.user.updateMany({ data: { dueNoticedOn: null } });
    expect(await t.app.get(DueNotices).check(morning)).toBe(1);
  });

  it("sends one event project.created to webhooks", async () => {
    await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", await t.login("chef@example.com"))
      .send({ enabled: true, internalHosts: [] })
      .expect(200);
    await t.prisma.webhook.create({
      data: {
        ownerId: annaId,
        urlSealed: "x",
        host: "hooks.example.com",
        hint: "abcd",
        secretSealed: "x",
        events: ["project.created", "task.created"],
      },
    });
    await send("/api/import?source=planner", planner()).expect(201);
    expect((await t.prisma.webhookDelivery.findMany()).map((entry) => entry.event)).toEqual([
      "project.created",
    ]);
  });
});

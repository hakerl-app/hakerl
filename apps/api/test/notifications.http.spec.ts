import {
  type NotificationInfo,
  type NotificationSettings,
  type NotificationType,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DUE_NOTICES_JOB, DueNotices } from "../src/notifications/due-notices.js";
import { NotificationsService } from "../src/notifications/notifications.service.js";
import { QueueService } from "../src/queue/queue.service.js";
import { RemindersService } from "../src/reminders/reminders.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Notifications in the app (D3, spec 7): every event reaches the right people.
// Cast: Anna owns a private project. Max and Tom may edit, Lena reads, Fremd has no access.

let t: TestApp;
let dueNotices: DueNotices;
type Who = "anna" | "max" | "tom" | "lena" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const names: Record<Who, string> = {
  anna: "Anna Kern",
  max: "Max Steiner",
  tom: "Tom Berger",
  lena: "Lena Graf",
  fremd: "Fremd Person",
};
let projectId: string;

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
  dueNotices = t.app.get(DueNotices);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "lena", "fremd"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, name: names[who], role: "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await as("anna")
    .post("/api/projects", { name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await as("anna")
    .put(`/api/projects/${projectId}/shares`, {
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.tom, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
  // What sharing itself told people is not the subject of most tests: start with empty lists.
  await t.prisma.notification.deleteMany();
});

afterAll(async () => {
  await t.close();
});

/** Creates a task as Anna (or somebody else) and gives its id. */
async function task(title: string, extra: object = {}, who: Who = "anna"): Promise<string> {
  const created = await as(who)
    .post(`/api/projects/${projectId}/tasks`, { title, ...extra })
    .expect(201);
  return created.body.id as string;
}
/** What a person finds at the bell, newest first, as "TYPE title (who did it)". */
async function told(who: Who): Promise<string[]> {
  const list = (await as(who).get("/api/notifications").expect(200)).body as NotificationInfo[];
  return list.map((entry) => `${entry.type} ${entry.title} (${entry.actor?.name ?? "-"})`);
}
const unread = async (who: Who) =>
  ((await as(who).get("/api/notifications/count").expect(200)).body as { unread: number }).unread;
/** The body of PUT /api/notifications/settings that sets the switch "In der App" of kinds. */
const switches = (inApp: Partial<Record<NotificationType, boolean>>) => ({
  types: Object.fromEntries(Object.entries(inApp).map(([type, on]) => [type, { inApp: on }])),
});

describe("a task is assigned (D3, SPEC 7)", () => {
  it("tells the people who are newly responsible, not the one who assigned them", async () => {
    const id = await task("Router tauschen");
    await as("anna")
      .patch(`/api/tasks/${id}`, { assigneeIds: [ids.max, ids.anna] })
      .expect(200);
    expect(await told("max")).toEqual(["ASSIGNED Router tauschen (Anna Kern)"]);
    // Anna made herself responsible as well: nobody is told about their own doing.
    expect(await told("anna")).toEqual([]);
    expect(await told("tom")).toEqual([]);

    // Somebody else adds Tom: only Tom is new. Max stays and hears nothing again.
    await as("max")
      .patch(`/api/tasks/${id}`, { assigneeIds: [ids.max, ids.anna, ids.tom] })
      .expect(200);
    expect(await told("tom")).toEqual(["ASSIGNED Router tauschen (Max Steiner)"]);
    expect(await told("max")).toHaveLength(1);
    expect(await told("anna")).toEqual([]);

    // Saving the same list again, or taking somebody off, tells nobody anything.
    await as("anna")
      .patch(`/api/tasks/${id}`, { assigneeIds: [ids.max, ids.tom] })
      .expect(200);
    expect(await told("max")).toHaveLength(1);
    expect(await told("tom")).toHaveLength(1);
  });

  it("also when the task is created with responsible people", async () => {
    await task("Angebot schreiben", { assigneeIds: [ids.tom, ids.anna] });
    expect(await told("tom")).toEqual(["ASSIGNED Angebot schreiben (Anna Kern)"]);
    expect(await told("anna")).toEqual([]);
  });

  it("names the task by its title of that moment, and leads to it", async () => {
    const id = await task("Alter Titel", { assigneeIds: [ids.max] });
    await as("anna").patch(`/api/tasks/${id}`, { title: "Neuer Titel" }).expect(200);
    const [entry] = (await as("max").get("/api/notifications").expect(200))
      .body as NotificationInfo[];
    expect(entry).toMatchObject({
      type: "ASSIGNED",
      title: "Alter Titel",
      taskId: id,
      projectId: null,
      readAt: null,
      actor: { id: ids.anna, name: "Anna Kern" },
    });
  });
});

describe("a task is checked off or opened again (D3, SPEC 7)", () => {
  it("tells the creator and the responsible people, without the one who did it", async () => {
    const id = await task("Backup prüfen", { assigneeIds: [ids.max, ids.tom] });
    await t.prisma.notification.deleteMany();

    await as("tom").patch(`/api/tasks/${id}`, { done: true }).expect(200);
    expect(await told("anna")).toEqual(["TASK_DONE Backup prüfen (Tom Berger)"]);
    expect(await told("max")).toEqual(["TASK_DONE Backup prüfen (Tom Berger)"]);
    expect(await told("tom")).toEqual([]);
    // Lena only reads the project and has nothing to do with the task.
    expect(await told("lena")).toEqual([]);

    await as("anna").patch(`/api/tasks/${id}`, { done: false }).expect(200);
    expect(await told("max")).toEqual([
      "TASK_REOPENED Backup prüfen (Anna Kern)",
      "TASK_DONE Backup prüfen (Tom Berger)",
    ]);
    expect(await told("tom")).toEqual(["TASK_REOPENED Backup prüfen (Anna Kern)"]);
    expect(await told("anna")).toHaveLength(1);
  });

  it("tells nobody when the state does not change", async () => {
    const id = await task("Backup prüfen", { assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();
    await as("tom").patch(`/api/tasks/${id}`, { done: false }).expect(200);
    await as("tom").patch(`/api/tasks/${id}`, { title: "Backup genau prüfen" }).expect(200);
    expect(await told("anna")).toEqual([]);
    expect(await told("max")).toEqual([]);
  });

  it("tells once when a card is dragged into the done column", async () => {
    const columns = (await as("anna").get(`/api/projects/${projectId}/board`).expect(200)).body
      .columns as { id: string; done: boolean }[];
    const done = columns.find((column) => column.done);
    expect(done).toBeDefined();
    const id = await task("Karte", { assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();
    await as("tom").patch(`/api/tasks/${id}`, { columnId: done?.id, position: 0 }).expect(200);
    expect(await told("max")).toEqual(["TASK_DONE Karte (Tom Berger)"]);
    expect(await told("anna")).toEqual(["TASK_DONE Karte (Tom Berger)"]);
  });

  it("tells once when two people check the same task off at the same moment", async () => {
    const id = await task("Gleichzeitig", { assigneeIds: [ids.lena] });
    await t.prisma.notification.deleteMany();
    const answers = await Promise.all([
      as("max").patch(`/api/tasks/${id}`, { done: true }),
      as("tom").patch(`/api/tasks/${id}`, { done: true }),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    // One of the two did it; Anna and Lena hear of it once.
    expect(await told("anna")).toHaveLength(1);
    expect(await told("lena")).toHaveLength(1);
    expect((await told("max")).length + (await told("tom")).length).toBe(0);
  });
});

describe("the bell: count, read, read all (D3)", () => {
  it("counts what is unread and marks one or all as read", async () => {
    const [a, b] = [
      await task("Erste", { assigneeIds: [ids.max] }),
      await task("Zweite", { assigneeIds: [ids.max] }),
    ];
    expect([a, b]).toHaveLength(2);
    expect(await unread("max")).toBe(2);
    const list = (await as("max").get("/api/notifications").expect(200)).body as NotificationInfo[];
    expect(list.map((entry) => entry.title)).toEqual(["Zweite", "Erste"]);

    const read = await as("max")
      .post(`/api/notifications/${list[0]?.id ?? ""}/read`)
      .expect(200);
    expect(read.body.readAt).not.toBeNull();
    expect(await unread("max")).toBe(1);

    await task("Dritte", { assigneeIds: [ids.max] });
    expect(await unread("max")).toBe(2);
    expect((await as("max").post("/api/notifications/read-all").expect(200)).body).toEqual({
      unread: 0,
    });
    expect(await unread("max")).toBe(0);
    // Read notifications stay in the list.
    expect(await told("max")).toHaveLength(3);
  });

  it("belongs to one person: nobody reads or marks the notifications of another", async () => {
    await task("Für Max", { assigneeIds: [ids.max] });
    const [entry] = (await as("max").get("/api/notifications").expect(200))
      .body as NotificationInfo[];
    await as("tom")
      .post(`/api/notifications/${entry?.id ?? ""}/read`)
      .expect(404);
    await as("fremd")
      .post(`/api/notifications/${entry?.id ?? ""}/read`)
      .expect(404);
    // "Read all" of somebody else leaves it unread.
    await as("tom").post("/api/notifications/read-all").expect(200);
    expect(await unread("max")).toBe(1);
    expect(await told("tom")).toEqual([]);
  });

  it("needs a signed-in user", async () => {
    await get(t.app, "/api/notifications").expect(401);
    await get(t.app, "/api/notifications/count").expect(401);
    await get(t.app, "/api/notifications/settings").expect(401);
    await post(t.app, "/api/notifications/read-all").expect(401);
    await put(t.app, "/api/notifications/settings")
      .send(switches({ ASSIGNED: false }))
      .expect(401);
  });

  it("shows and counts only what the person can still see (SPEC 4.1)", async () => {
    const id = await task("Geheim", { assigneeIds: [ids.max] });
    expect(await unread("max")).toBe(1);
    // In the trash: gone from the bell. Restored: back.
    await as("anna").del(`/api/tasks/${id}`).expect(204);
    expect(await told("max")).toEqual([]);
    expect(await unread("max")).toBe(0);
    await as("anna").post(`/api/tasks/${id}/restore`).expect(200);
    expect(await unread("max")).toBe(1);
    // Access taken away: gone, also from the counter.
    await as("anna")
      .put(`/api/projects/${projectId}/shares`, { users: [{ userId: ids.tom, role: "EDIT" }] })
      .expect(200);
    expect(await told("max")).toEqual([]);
    expect(await unread("max")).toBe(0);
  });

  it("hides the kinds about the AI budget once the admin became a member", async () => {
    await t.prisma.user.update({ where: { id: ids.max }, data: { role: "ADMIN" } });
    await t.prisma.notification.create({
      data: { userId: ids.max, type: "AI_BUDGET_WARNING", title: "Budget der KI" },
    });
    expect(await unread("max")).toBe(1);
    await t.prisma.user.update({ where: { id: ids.max }, data: { role: "MEMBER" } });
    expect(await told("max")).toEqual([]);
    expect(await unread("max")).toBe(0);
  });

  it("tells nothing to an account that is locked", async () => {
    const id = await task("Für Max", { assigneeIds: [ids.max, ids.tom] });
    await t.prisma.notification.deleteMany();
    // Max is locked after he was made responsible; then the task is checked off.
    await t.prisma.user.update({ where: { id: ids.max }, data: { disabledAt: new Date() } });
    await as("anna").patch(`/api/tasks/${id}`, { done: true }).expect(200);
    expect(await t.prisma.notification.count({ where: { userId: ids.max } })).toBe(0);
    expect(await told("tom")).toEqual(["TASK_DONE Für Max (Anna Kern)"]);
  });
});

describe("switches per kind of event and channel (D3, D4, D5, D10, SPEC 7 and 8)", () => {
  const settings = async (who: Who) =>
    (await as(who).get("/api/notifications/settings").expect(200)).body as NotificationSettings;
  const personal = { inApp: true, email: false, push: true };

  it("starts with the defaults of each channel, and only the channels there are per kind", async () => {
    expect(await settings("max")).toEqual({
      emailMode: "INSTANT",
      weekMail: false,
      available: { email: false, push: false },
      teamsProjects: [],
      types: {
        REMINDER: personal,
        ASSIGNED: personal,
        MENTIONED: personal,
        COMMENT: personal,
        TASK_DONE: { ...personal, teams: true },
        TASK_REOPENED: personal,
        DUE_TODAY: personal,
        DEADLINE: personal,
        OVERDUE: { ...personal, teams: true },
        APPROVAL_ASKED: personal,
        APPROVAL_GRANTED: personal,
        APPROVAL_REFUSED: personal,
        PROJECT_ADDED: personal,
        // A new task goes to the Teams channel only.
        TASK_CREATED: { teams: true },
      },
    });
  });

  it("offers the kinds about the AI budget to admins only", async () => {
    await t.createUser({ email: "admin@example.com", name: "Ada Admin", role: "ADMIN" });
    const admin = await t.login("admin@example.com");
    const body = (await get(t.app, "/api/notifications/settings").set("Cookie", admin).expect(200))
      .body as NotificationSettings;
    expect(body.types.AI_BUDGET_WARNING).toEqual(personal);
    expect(body.types.AI_BUDGET_REACHED).toEqual(personal);
    expect((await settings("max")).types.AI_BUDGET_WARNING).toBeUndefined();
    const refused = await as("max")
      .put("/api/notifications/settings", { types: { AI_BUDGET_WARNING: { inApp: false } } })
      .expect(400);
    expect(refused.body.code).toBe("NOTIFICATION_CHANNEL_UNAVAILABLE");
  });

  it("changes only the switch that is sent; a kind switched off tells this person nothing", async () => {
    const changed = await as("max")
      .put("/api/notifications/settings", switches({ ASSIGNED: false }))
      .expect(200);
    expect((changed.body as NotificationSettings).types.ASSIGNED).toEqual({
      ...personal,
      inApp: false,
    });
    expect((changed.body as NotificationSettings).types.TASK_DONE).toEqual({
      ...personal,
      teams: true,
    });
    const email = await as("max")
      .put("/api/notifications/settings", { types: { ASSIGNED: { email: true } } })
      .expect(200);
    expect((email.body as NotificationSettings).types.ASSIGNED).toEqual({
      inApp: false,
      email: true,
      push: true,
    });

    const id = await task("Leise", { assigneeIds: [ids.max, ids.tom] });
    // Max hears nothing about the assignment, Tom does; Max still hears that it was done.
    // E-mail and push are not set up: switched on, they reach nobody, and nothing is stored.
    expect(await told("max")).toEqual([]);
    expect(await t.prisma.notification.count({ where: { userId: ids.max } })).toBe(0);
    expect(await told("tom")).toEqual(["ASSIGNED Leise (Anna Kern)"]);
    await as("tom").patch(`/api/tasks/${id}`, { done: true }).expect(200);
    expect(await told("max")).toEqual(["TASK_DONE Leise (Tom Berger)"]);

    // Switched on again, the next assignment is told.
    await as("max")
      .put("/api/notifications/settings", switches({ ASSIGNED: true }))
      .expect(200);
    await task("Wieder laut", { assigneeIds: [ids.max] });
    expect(await told("max")).toEqual([
      "ASSIGNED Wieder laut (Anna Kern)",
      "TASK_DONE Leise (Tom Berger)",
    ]);
  });

  it("keeps the e-mail mode, once for all kinds", async () => {
    await as("max").put("/api/notifications/settings", { emailMode: "DAILY" }).expect(200);
    expect((await settings("max")).emailMode).toBe("DAILY");
    expect((await settings("tom")).emailMode).toBe("INSTANT");
    await as("max").put("/api/notifications/settings", { emailMode: "WEEKLY" }).expect(400);
    expect((await settings("max")).emailMode).toBe("DAILY");
  });

  it("refuses a channel there is not for a kind, and anything unknown", async () => {
    for (const body of [
      { types: { MENTIONED: { teams: false } } },
      { types: { TASK_CREATED: { inApp: false } } },
      { types: { ASSIGNED: { inApp: false }, COMMENT: { teams: true } } },
    ]) {
      const refused = await as("max").put("/api/notifications/settings", body).expect(400);
      expect(refused.body.code).toBe("NOTIFICATION_CHANNEL_UNAVAILABLE");
    }
    // Refused as a whole: the switch sent along with it did not change either.
    expect((await settings("max")).types.ASSIGNED).toEqual(personal);
    for (const body of [
      { ASSIGNED: false },
      { types: { UNKNOWN: { inApp: false } } },
      { types: { ASSIGNED: { fax: true } } },
      { types: { ASSIGNED: { inApp: "nein" } } },
      { colour: "rot" },
    ]) {
      await as("max").put("/api/notifications/settings", body).expect(400);
    }
    expect((await settings("max")).types.ASSIGNED).toEqual(personal);
  });

  it("is personal, and needs a session and the CSRF header", async () => {
    await as("max")
      .put("/api/notifications/settings", switches({ COMMENT: false }))
      .expect(200);
    expect((await settings("tom")).types.COMMENT).toEqual(personal);
    expect((await settings("max")).types.COMMENT).toEqual({ ...personal, inApp: false });
    await put(t.app, "/api/notifications/settings")
      .send(switches({ COMMENT: true }))
      .expect(401);
    const { default: request } = await import("supertest");
    await request(t.app.getHttpServer())
      .put("/api/notifications/settings")
      .set("Cookie", cookies.max)
      .send(switches({ COMMENT: true }))
      .expect(403);
    expect((await settings("max")).types.COMMENT).toEqual({ ...personal, inApp: false });
  });
});

describe("a notification for e-mail or push only (D4, D5)", () => {
  const at = (clock: string, date = "2030-01-15") => new Date(`${date}T${clock}:00.000Z`);
  /** Sets up a channel as the admin will: the entries it needs in the system settings. */
  const setUp = async (...keys: string[]) => {
    for (const key of keys) {
      await t.prisma.systemSetting.create({
        data: {
          key,
          // Push counts while it is switched on.
          value:
            key === "push"
              ? { enabled: true, publicKey: "k", privateSealed: "k", subject: "mailto:a@b.at" }
              : {},
        },
      });
    }
    // Push reaches only somebody with a device: everybody here has one.
    if (keys.includes("push")) {
      for (const who of ["anna", "max", "tom", "lena"] as const) {
        const session = await t.prisma.session.findFirstOrThrow({ where: { userId: ids[who] } });
        await t.prisma.pushSubscription.create({
          data: {
            userId: ids[who],
            sessionId: session.id,
            endpoint: `https://fcm.googleapis.com/fcm/send/${who}`,
            p256dh: "p".repeat(87),
            auth: "a".repeat(22),
          },
        });
      }
    }
  };
  const deliveries = (who: Who) =>
    t.prisma.notificationDelivery.findMany({
      where: { notification: { userId: ids[who] } },
      select: { channel: true, state: true, notification: { select: { type: true } } },
      orderBy: { channel: "asc" },
    });
  const remindAt930 = async (who: Who, id: string) =>
    as(who)
      .post(`/api/tasks/${id}/reminders`, {
        kind: "ABSOLUTE",
        at: { date: "2030-01-15", time: "09:30" },
      })
      .expect(201);

  it("tells the settings which channels the admin has set up", async () => {
    await setUp("mail");
    expect(
      (
        (await as("max").get("/api/notifications/settings").expect(200))
          .body as NotificationSettings
      ).available,
    ).toEqual({ email: false, push: false });
    await setUp("app", "push");
    expect(
      (
        (await as("max").get("/api/notifications/settings").expect(200))
          .body as NotificationSettings
      ).available,
    ).toEqual({ email: true, push: true });
  });

  it("stores a reminder with the app off and e-mail on, but not at the bell", async () => {
    await setUp("mail", "app");
    const id = await task("Router tauschen");
    await remindAt930("max", id);
    await as("max")
      .put("/api/notifications/settings", {
        types: { REMINDER: { inApp: false, email: true } },
      })
      .expect(200);
    expect(await t.app.get(RemindersService).deliverDue(at("08:31"))).toBe(1);
    expect(await told("max")).toEqual([]);
    expect(await unread("max")).toBe(0);
    expect(
      await t.prisma.notification.findMany({
        where: { userId: ids.max },
        select: { type: true, showInApp: true },
      }),
    ).toEqual([{ type: "REMINDER", showInApp: false }]);
    // One mail waits to be sent; push is not set up, so nothing waits for it.
    expect(await deliveries("max")).toEqual([
      { channel: "EMAIL", state: "PENDING", notification: { type: "REMINDER" } },
    ]);
    // "Alle als gelesen markieren" at the bell does not touch it.
    await as("max").post("/api/notifications/read-all").expect(200);
    expect(await t.prisma.notification.count({ where: { userId: ids.max, readAt: null } })).toBe(1);
    const mine = await as("max").get(`/api/tasks/${id}/reminders`).expect(200);
    expect((mine.body as { status: string }[]).map((entry) => entry.status)).toEqual(["SENT"]);
  });

  it("waits for the daily mail in that mode, and goes to push where push is set up", async () => {
    await setUp("mail", "app", "push");
    await as("max").put("/api/notifications/settings", { emailMode: "DAILY" }).expect(200);
    await as("max")
      .put("/api/notifications/settings", { types: { ASSIGNED: { email: true } } })
      .expect(200);
    await task("Angebot", { assigneeIds: [ids.max, ids.tom] });
    expect(await told("max")).toEqual(["ASSIGNED Angebot (Anna Kern)"]);
    expect(await deliveries("max")).toEqual([
      { channel: "EMAIL", state: "DIGEST", notification: { type: "ASSIGNED" } },
      { channel: "PUSH", state: "PENDING", notification: { type: "ASSIGNED" } },
    ]);
    // Tom kept the defaults: no e-mail, but push.
    expect(await deliveries("tom")).toEqual([
      { channel: "PUSH", state: "PENDING", notification: { type: "ASSIGNED" } },
    ]);
  });

  it("lets a reminder expire without a notification only when every channel is off", async () => {
    await setUp("push");
    const id = await task("Router tauschen");
    await remindAt930("max", id);
    await remindAt930("tom", id);
    // Max: the app off, push still on by default. Tom: every channel off.
    await as("max")
      .put("/api/notifications/settings", switches({ REMINDER: false }))
      .expect(200);
    await as("tom")
      .put("/api/notifications/settings", { types: { REMINDER: { inApp: false, push: false } } })
      .expect(200);
    expect(await t.app.get(RemindersService).deliverDue(at("08:31"))).toBe(1);
    expect(await deliveries("max")).toEqual([
      { channel: "PUSH", state: "PENDING", notification: { type: "REMINDER" } },
    ]);
    expect(await told("max")).toEqual([]);
    expect(await t.prisma.notification.count({ where: { userId: ids.tom } })).toBe(0);
    const toms = await as("tom").get(`/api/tasks/${id}/reminders`).expect(200);
    expect((toms.body as { status: string }[]).map((entry) => entry.status)).toEqual(["EXPIRED"]);
  });

  it("does the same in the daily check for due tasks", async () => {
    await setUp("mail", "app");
    await task("Heute", {
      due: { date: "2030-01-15", time: null },
      assigneeIds: [ids.max, ids.tom],
    });
    await as("max")
      .put("/api/notifications/settings", { types: { DUE_TODAY: { inApp: false, email: true } } })
      .expect(200);
    await as("tom")
      .put("/api/notifications/settings", switches({ DUE_TODAY: false }))
      .expect(200);
    await t.prisma.notification.deleteMany();
    expect(await t.app.get(DueNotices).check(at("06:00"))).toBe(1);
    expect(await told("max")).toEqual([]);
    expect(await deliveries("max")).toEqual([
      { channel: "EMAIL", state: "PENDING", notification: { type: "DUE_TODAY" } },
    ]);
    // Tom has the app off and no other channel that can deliver: nothing is stored.
    expect(await t.prisma.notification.count({ where: { userId: ids.tom } })).toBe(0);
  });
});

describe("a comment is written (D3, SPEC 7)", () => {
  const comment = (who: Who, id: string, body: string, mentions: Who[] = []) =>
    as(who).post(`/api/tasks/${id}/comments`, {
      body,
      ...(mentions.length > 0 ? { mentionIds: mentions.map((person) => ids[person]) } : {}),
    });

  it("tells the creator and the responsible people, without the author", async () => {
    const id = await task("Router tauschen", { assigneeIds: [ids.max, ids.tom] });
    await t.prisma.notification.deleteMany();

    await comment("tom", id, "Ist bestellt.").expect(201);
    expect(await told("anna")).toEqual(["COMMENT Router tauschen (Tom Berger)"]);
    expect(await told("max")).toEqual(["COMMENT Router tauschen (Tom Berger)"]);
    expect(await told("tom")).toEqual([]);
    // Lena reads the project, but the task is neither hers nor made by her.
    expect(await told("lena")).toEqual([]);

    // The creator comments: only the responsible people hear of it.
    await comment("anna", id, "Danke.").expect(201);
    expect(await told("anna")).toHaveLength(1);
    expect(await told("max")).toHaveLength(2);
    expect(await told("tom")).toEqual(["COMMENT Router tauschen (Anna Kern)"]);
  });

  it("tells somebody who is named that they were named, and that once", async () => {
    const id = await task("Router tauschen", { assigneeIds: [ids.tom] });
    await t.prisma.notification.deleteMany();

    await comment("max", id, "@Lena Graf bitte ansehen, @Tom Berger auch.", ["lena", "tom"]).expect(
      201,
    );
    expect(await told("lena")).toEqual(["MENTIONED Router tauschen (Max Steiner)"]);
    // Tom is responsible and named: he hears of it as a mention, not twice.
    expect(await told("tom")).toEqual(["MENTIONED Router tauschen (Max Steiner)"]);
    expect(await told("anna")).toEqual(["COMMENT Router tauschen (Max Steiner)"]);
    expect(await told("max")).toEqual([]);

    // Naming oneself tells nobody anything new.
    await comment("max", id, "Notiz an mich: @Max Steiner", ["max"]).expect(201);
    expect(await told("max")).toEqual([]);
  });

  it("tells somebody who is named only when the comment is changed later", async () => {
    const id = await task("Router tauschen");
    const written = await comment("max", id, "@Lena Graf bitte ansehen.", ["lena"]).expect(201);
    await t.prisma.notification.deleteMany();

    await as("max")
      .patch(`/api/comments/${written.body.id as string}`, {
        body: "@Lena Graf und @Tom Berger bitte ansehen.",
        mentionIds: [ids.lena, ids.tom],
      })
      .expect(200);
    expect(await told("tom")).toEqual(["MENTIONED Router tauschen (Max Steiner)"]);
    // Lena was named before and told then; a changed text is no new comment for the creator.
    expect(await told("lena")).toEqual([]);
    expect(await told("anna")).toEqual([]);
  });
});

describe("somebody is added to a project (D3, SPEC 7)", () => {
  const project = async (name: string, who: Who = "anna", extra: object = {}) =>
    (
      await as(who)
        .post("/api/projects", { name, visibility: "PRIVATE", ...extra })
        .expect(201)
    ).body.id as string;
  const share = (id: string, users: Who[], teams: string[] = [], who: Who = "anna") =>
    as(who).put(`/api/projects/${id}/shares`, {
      users: users.map((person) => ({ userId: ids[person], role: "EDIT" })),
      teams: teams.map((teamId) => ({ teamId, role: "READ" })),
    });

  it("tells the people who get access, in person or through a team, and nobody else", async () => {
    const team = await t.prisma.team.create({
      data: {
        name: "Technik",
        members: { create: [{ userId: ids.tom }, { userId: ids.lena }, { userId: ids.max }] },
      },
    });
    const id = await project("Umzug");
    await share(id, ["max"], [team.id]).expect(200);
    for (const who of ["max", "tom", "lena"] as const) {
      expect(await told(who)).toEqual(["PROJECT_ADDED Umzug (Anna Kern)"]);
    }
    expect(await told("anna")).toEqual([]);
    expect(await told("fremd")).toEqual([]);
    // The notification is about the project, not about a task.
    const [entry] = (await as("max").get("/api/notifications").expect(200))
      .body as NotificationInfo[];
    expect(entry).toMatchObject({ type: "PROJECT_ADDED", projectId: id, taskId: null });

    // Saving again, or changing a role, adds nobody: nobody is told again.
    await share(id, ["max", "tom"], [team.id]).expect(200);
    expect(await told("tom")).toHaveLength(1);
    expect(await told("max")).toHaveLength(1);
    // One more person: only that person.
    await share(id, ["max", "tom", "fremd"], [team.id]).expect(200);
    expect(await told("fremd")).toEqual(["PROJECT_ADDED Umzug (Anna Kern)"]);
    expect(await told("lena")).toHaveLength(1);
  });

  it("goes from the bell again when the access is taken away", async () => {
    const id = await project("Umzug");
    await share(id, ["max"]).expect(200);
    expect(await unread("max")).toBe(1);
    await share(id, []).expect(200);
    expect(await told("max")).toEqual([]);
    expect(await unread("max")).toBe(0);
  });

  it("tells nobody when a project is opened to everybody", async () => {
    const id = await project("Für alle");
    await as("anna").patch(`/api/projects/${id}`, { visibility: "TEAM" }).expect(200);
    await share(id, ["max"]).expect(200);
    for (const who of ["max", "tom", "lena", "fremd"] as const) {
      expect(await told(who)).toEqual([]);
    }
  });

  it("tells the new owner when a project is handed over to somebody new to it", async () => {
    const id = await project("Übergabe");
    await as("anna").post(`/api/projects/${id}/owner`, { userId: ids.tom }).expect(200);
    expect(await told("tom")).toEqual(["PROJECT_ADDED Übergabe (Anna Kern)"]);
    // Anna keeps access and did it herself.
    expect(await told("anna")).toEqual([]);
    // Handing it on to somebody who is in the project already tells nobody.
    await as("tom").post(`/api/projects/${id}/owner`, { userId: ids.anna }).expect(200);
    expect(await told("anna")).toEqual([]);
  });

  it("tells the people who come along into a copy", async () => {
    await as("anna")
      .post(`/api/projects/${projectId}/copy`, { name: "Kopie für 2027", people: true })
      .expect(201);
    for (const who of ["max", "tom", "lena"] as const) {
      expect(await told(who)).toEqual(["PROJECT_ADDED Kopie für 2027 (Anna Kern)"]);
    }
    expect(await told("anna")).toEqual([]);
    // A copy without its people is private: nobody is told.
    await t.prisma.notification.deleteMany();
    await as("anna").post(`/api/projects/${projectId}/copy`, { name: "Nur für mich" }).expect(201);
    expect(await t.prisma.notification.count()).toBe(0);
  });
});

describe("due today and overdue: the daily check at 07:00 (D3, SPEC 7)", () => {
  // Everybody lives in Europe/Vienna unless a test says otherwise. In January that is one
  // hour ahead of UTC: 07:00 in Vienna is 06:00 UTC.
  const at = (clock: string, date = "2030-01-15") => new Date(`${date}T${clock}:00.000Z`);
  const due = (date: string, time: string | null = null) => ({ due: { date, time } });

  it("tells the responsible people, and the creator when nobody is responsible", async () => {
    await task("Mit Zuständigen", { ...due("2030-01-15"), assigneeIds: [ids.max, ids.tom] });
    await task("Ohne Zuständige", due("2030-01-15"), "tom");
    await task("Erst morgen", { ...due("2030-01-16"), assigneeIds: [ids.max] });
    await task("Ohne Termin", { assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();

    expect(await dueNotices.check(at("06:00"))).toBe(3);
    expect(await told("max")).toEqual(["DUE_TODAY Mit Zuständigen (-)"]);
    expect(await told("tom")).toEqual(
      expect.arrayContaining(["DUE_TODAY Mit Zuständigen (-)", "DUE_TODAY Ohne Zuständige (-)"]),
    );
    expect(await told("tom")).toHaveLength(2);
    // Anna created "Mit Zuständigen", but others are responsible: she is not told.
    expect(await told("anna")).toEqual([]);
    expect(await told("lena")).toEqual([]);
  });

  it("serves a user once per day, from 07:00 on their own clocks", async () => {
    await task("Heute", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();
    // 06:59 in Vienna: too early.
    expect(await dueNotices.check(at("05:59"))).toBe(0);
    expect(await told("max")).toEqual([]);
    expect(await dueNotices.check(at("06:00"))).toBe(1);
    // Every later run of the day finds the day done, also for tasks that came since.
    await task("Kam später", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany({ where: { type: "ASSIGNED" } });
    expect(await dueNotices.check(at("07:00"))).toBe(0);
    expect(await dueNotices.check(at("20:00"))).toBe(0);
    expect(await told("max")).toEqual(["DUE_TODAY Heute (-)"]);
  });

  it("makes up for a pause of the server: the first run after 07:00 does the check", async () => {
    await task("Heute", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();
    // The server was down in the morning; the run at 11:00 in Vienna is the first of the day.
    expect(await dueNotices.check(at("10:00"))).toBe(1);
    expect(await told("max")).toEqual(["DUE_TODAY Heute (-)"]);
  });

  it("tells about an overdue task once, on the first check after its day", async () => {
    await task("Gestern fällig", { ...due("2030-01-14"), assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();
    expect(await dueNotices.check(at("06:00"))).toBe(1);
    expect(await told("max")).toEqual(["OVERDUE Gestern fällig (-)"]);
    // The next days it is still overdue, and nobody is told again.
    expect(await dueNotices.check(at("06:00", "2030-01-16"))).toBe(0);
    expect(await dueNotices.check(at("06:00", "2030-01-17"))).toBe(0);
    expect(await told("max")).toHaveLength(1);
  });

  it("tells first that a task is due today and the day after that it is overdue", async () => {
    await task("Angebot", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();
    await dueNotices.check(at("06:00"));
    await dueNotices.check(at("06:00", "2030-01-16"));
    await dueNotices.check(at("06:00", "2030-01-17"));
    expect(await told("max")).toEqual(["OVERDUE Angebot (-)", "DUE_TODAY Angebot (-)"]);
  });

  it("leaves out what is done, archived, in the trash or in an archived project", async () => {
    const doneId = await task("Erledigt", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await as("anna").patch(`/api/tasks/${doneId}`, { done: true }).expect(200);
    const trashed = await task("Im Papierkorb", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await as("anna").del(`/api/tasks/${trashed}`).expect(204);
    const other = (
      await as("anna").post("/api/projects", { name: "Altes Projekt", visibility: "PRIVATE" })
    ).body.id as string;
    await as("anna")
      .post(`/api/projects/${other}/tasks`, { title: "Im Archiv-Projekt", ...due("2030-01-15") })
      .expect(201);
    await as("anna").post(`/api/projects/${other}/archive`).expect(200);
    await task("Zählt", { ...due("2030-01-15"), assigneeIds: [ids.max] });
    await t.prisma.notification.deleteMany();

    expect(await dueNotices.check(at("06:00"))).toBe(1);
    expect(await told("max")).toEqual(["DUE_TODAY Zählt (-)"]);
    expect(await told("anna")).toEqual([]);
  });

  it("goes by the day on the clocks of each user", async () => {
    // Tom lives in New York: 07:00 there is 12:00 UTC in January.
    await t.prisma.user.update({ where: { id: ids.tom }, data: { timezone: "America/New_York" } });
    // Due at 02:00 in Vienna on the 16th: for Tom that moment is the evening of the 15th.
    await task("Früh am Morgen", {
      ...due("2030-01-16", "02:00"),
      assigneeIds: [ids.max, ids.tom],
    });
    await t.prisma.notification.deleteMany();

    // Morning in Vienna on the 15th: for Max the task is due tomorrow; Tom still sleeps.
    expect(await dueNotices.check(at("06:00"))).toBe(0);
    // Morning in New York on the 15th: for Tom it is due today.
    expect(await dueNotices.check(at("12:00"))).toBe(1);
    expect(await told("tom")).toEqual(["DUE_TODAY Früh am Morgen (-)"]);
    // Morning in Vienna on the 16th: now it is due today for Max.
    expect(await dueNotices.check(at("06:00", "2030-01-16"))).toBe(1);
    expect(await told("max")).toEqual(["DUE_TODAY Früh am Morgen (-)"]);
  });

  it("respects the switch and the access of each person", async () => {
    await task("Heute", { ...due("2030-01-15"), assigneeIds: [ids.max, ids.tom] });
    await as("max")
      .put("/api/notifications/settings", switches({ DUE_TODAY: false }))
      .expect(200);
    await t.prisma.notification.deleteMany();
    expect(await dueNotices.check(at("06:00"))).toBe(1);
    expect(await told("max")).toEqual([]);
    expect(await told("tom")).toEqual(["DUE_TODAY Heute (-)"]);

    // A creator who lost access to the project is not told about its tasks any more.
    const own = await task("Von Tom angelegt", due("2030-01-16"), "tom");
    expect(own).toBeTruthy();
    await as("anna")
      .put(`/api/projects/${projectId}/shares`, { users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    await t.prisma.notification.deleteMany();
    // The next morning: "Heute" is overdue for Max (that kind is still switched on). Tom is
    // told nothing, neither about that task nor about the one he created.
    expect(await dueNotices.check(at("06:00", "2030-01-16"))).toBe(1);
    expect(await told("max")).toEqual(["OVERDUE Heute (-)"]);
    expect(await t.prisma.notification.count({ where: { userId: ids.tom } })).toBe(0);
  });

  it("stores nothing twice when several servers run the check at the same moment", async () => {
    await task("Heute", { ...due("2030-01-15"), assigneeIds: [ids.max, ids.tom] });
    await t.prisma.notification.deleteMany();
    const counts = await Promise.all([
      dueNotices.check(at("06:00")),
      dueNotices.check(at("06:00")),
      dueNotices.check(at("06:00")),
    ]);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(2);
    expect(await told("max")).toHaveLength(1);
    expect(await told("tom")).toHaveLength(1);
  });

  it("is registered as a job that runs every hour", () => {
    expect(t.app.get(QueueService).jobNames).toContain(DUE_NOTICES_JOB);
  });
});

describe("corners found by the review of phase 6 (D3)", () => {
  const at = (clock: string, date = "2030-01-15") => new Date(`${date}T${clock}:00.000Z`);
  const shareWith = (people: Who[]) =>
    as("anna")
      .put(`/api/projects/${projectId}/shares`, {
        users: people.map((person) => ({ userId: ids[person], role: "EDIT" })),
      })
      .expect(200);

  it("respects the switch for reminders: with the kind off, a reminder that comes tells nothing", async () => {
    const id = await task("Router tauschen");
    for (const who of ["max", "tom"] as const) {
      await as(who)
        .post(`/api/tasks/${id}/reminders`, {
          kind: "ABSOLUTE",
          at: { date: "2030-01-15", time: "09:30" },
        })
        .expect(201);
    }
    await as("max")
      .put("/api/notifications/settings", switches({ REMINDER: false }))
      .expect(200);

    // 09:30 in Vienna is 08:30 UTC.
    expect(await t.app.get(RemindersService).deliverDue(at("08:31"))).toBe(1);
    expect(await told("max")).toEqual([]);
    expect(await unread("max")).toBe(0);
    expect(await t.prisma.notification.count({ where: { userId: ids.max } })).toBe(0);
    // Tom has the kind on and is reminded.
    expect(await told("tom")).toEqual(["REMINDER Router tauschen (-)"]);
    // Max's reminder is over, it does not wait for the switch to come back.
    const mine = await as("max").get(`/api/tasks/${id}/reminders`).expect(200);
    expect((mine.body as { status: string }[]).map((entry) => entry.status)).toEqual(["EXPIRED"]);
  });

  it("tells somebody who is named but has that kind off about the comment instead", async () => {
    const id = await task("Router tauschen", { assigneeIds: [ids.tom] });
    await t.prisma.notification.deleteMany();
    await as("tom")
      .put("/api/notifications/settings", switches({ MENTIONED: false }))
      .expect(200);
    await as("max")
      .post(`/api/tasks/${id}/comments`, {
        body: "@Tom Berger bitte ansehen",
        mentionIds: [ids.tom],
      })
      .expect(201);
    // Tom is responsible and has "Neuer Kommentar" on: he hears of the comment that way.
    expect(await told("tom")).toEqual(["COMMENT Router tauschen (Max Steiner)"]);

    // With both kinds on it stays one notification, the mention.
    await as("tom")
      .put("/api/notifications/settings", switches({ MENTIONED: true }))
      .expect(200);
    await t.prisma.notification.deleteMany();
    await as("max")
      .post(`/api/tasks/${id}/comments`, { body: "@Tom Berger noch einmal", mentionIds: [ids.tom] })
      .expect(201);
    expect(await told("tom")).toEqual(["MENTIONED Router tauschen (Max Steiner)"]);

    // With both kinds off: nothing.
    await as("tom")
      .put("/api/notifications/settings", switches({ MENTIONED: false, COMMENT: false }))
      .expect(200);
    await t.prisma.notification.deleteMany();
    await as("max")
      .post(`/api/tasks/${id}/comments`, { body: "@Tom Berger und nochmal", mentionIds: [ids.tom] })
      .expect(201);
    expect(await told("tom")).toEqual([]);
  });

  it("stores nothing for somebody who cannot see the task when it happens (SPEC 4.1)", async () => {
    // Tom created the task and is responsible for it; then he loses access to the project.
    const id = await task("Angebot", { assigneeIds: [ids.tom] }, "tom");
    await shareWith(["max"]);
    await t.prisma.notification.deleteMany();
    await as("anna").patch(`/api/tasks/${id}`, { title: "Geheim" }).expect(200);
    await as("max").post(`/api/tasks/${id}/comments`, { body: "Ein Wort dazu" }).expect(201);
    await as("anna").patch(`/api/tasks/${id}`, { done: true }).expect(200);
    await as("anna").patch(`/api/tasks/${id}`, { done: false }).expect(200);
    // Nothing is kept for Tom: not hidden for later, not at all.
    expect(await t.prisma.notification.count({ where: { userId: ids.tom } })).toBe(0);

    // So nothing from that time comes up when he is let in again.
    await as("anna").patch(`/api/tasks/${id}`, { title: "Angebot" }).expect(200);
    await shareWith(["max", "tom"]);
    expect((await told("tom")).filter((entry) => !entry.startsWith("PROJECT_ADDED"))).toEqual([]);
    expect((await told("tom")).join(" ")).not.toContain("Geheim");
    // From now on he is told again.
    await as("max").post(`/api/tasks/${id}/comments`, { body: "Wieder da" }).expect(201);
    expect((await told("tom"))[0]).toBe("COMMENT Angebot (Max Steiner)");
  });

  it("marks as read only what the person can see: what is hidden comes back unread", async () => {
    const hidden = await task("Im Papierkorb", { assigneeIds: [ids.max] });
    await task("Sichtbar", { assigneeIds: [ids.max] });
    expect(await unread("max")).toBe(2);
    await as("anna").del(`/api/tasks/${hidden}`).expect(204);
    expect(await unread("max")).toBe(1);

    await as("max").post("/api/notifications/read-all").expect(200);
    expect(await unread("max")).toBe(0);
    // The task comes back from the trash: Max was never told about it, so it is unread.
    await as("anna").post(`/api/tasks/${hidden}/restore`).expect(200);
    expect(await unread("max")).toBe(1);
    const list = (await as("max").get("/api/notifications").expect(200)).body as NotificationInfo[];
    expect(
      list.map((entry) => `${entry.title} ${entry.readAt === null ? "unread" : "read"}`).sort(),
    ).toEqual(["Im Papierkorb unread", "Sichtbar read"]);
  });

  it("marks as read up to the newest notification the list showed, when the list says which", async () => {
    await task("Erste", { assigneeIds: [ids.max] });
    await task("Zweite", { assigneeIds: [ids.max] });
    const shown = (await as("max").get("/api/notifications").expect(200))
      .body as NotificationInfo[];
    expect(shown.map((entry) => entry.title)).toEqual(["Zweite", "Erste"]);
    // A third one arrives after the list was loaded.
    await task("Dritte", { assigneeIds: [ids.max] });
    expect(await unread("max")).toBe(3);

    const marked = await as("max")
      .post("/api/notifications/read-all", { upTo: shown[0]?.id })
      .expect(200);
    expect(marked.body).toEqual({ unread: 1 });
    const list = (await as("max").get("/api/notifications").expect(200)).body as NotificationInfo[];
    expect(
      list.map((entry) => `${entry.title} ${entry.readAt === null ? "unread" : "read"}`),
    ).toEqual(["Dritte unread", "Zweite read", "Erste read"]);

    // The boundary has to be an own notification; anything else marks nothing.
    const foreign = (await as("tom").get("/api/notifications").expect(200))
      .body as NotificationInfo[];
    expect(foreign).toEqual([]);
    await task("Für Tom", { assigneeIds: [ids.tom] });
    const toms = (await as("tom").get("/api/notifications").expect(200)).body as NotificationInfo[];
    await as("max").post("/api/notifications/read-all", { upTo: toms[0]?.id }).expect(404);
    await as("max").post("/api/notifications/read-all", { upTo: "keine-id" }).expect(400);
    await as("max")
      .post("/api/notifications/read-all", { upTo: shown[0]?.id, more: 1 })
      .expect(400);
    expect(await unread("max")).toBe(1);
    // Without a boundary everything the person can see is marked, as before.
    expect((await as("max").post("/api/notifications/read-all").expect(200)).body).toEqual({
      unread: 0,
    });
  });

  it("does not tell an admin who takes over a project that they did so", async () => {
    const admin = await t.createUser({
      email: "chefin@example.com",
      name: "Chefin Admin",
      role: "ADMIN",
    });
    const adminCookie = await t.login("chefin@example.com");
    const orphan = async (name: string) => {
      const created = await as("tom").post("/api/projects", { name, visibility: "PRIVATE" });
      return (created.body as { id: string }).id;
    };
    const first = await orphan("Verwaist eins");
    const second = await orphan("Verwaist zwei");
    await t.prisma.user.update({ where: { id: ids.tom }, data: { disabledAt: new Date() } });

    await post(t.app, `/api/admin/projects/${first}/owner`)
      .set("Cookie", adminCookie)
      .send({ userId: admin.id })
      .expect(200);
    expect(await t.prisma.notification.count({ where: { userId: admin.id } })).toBe(0);

    // Somebody else who gets the project is told, without a name: admins do not show up in
    // other people's projects.
    await post(t.app, `/api/admin/projects/${second}/owner`)
      .set("Cookie", adminCookie)
      .send({ userId: ids.max })
      .expect(200);
    expect(await told("max")).toEqual(["PROJECT_ADDED Verwaist zwei (-)"]);
    expect(await t.prisma.notification.count({ where: { userId: admin.id } })).toBe(0);
  });

  it("serves the others when the daily check fails for one user, and makes up for it later", async () => {
    await task("Für Max", { due: { date: "2030-01-15", time: null }, assigneeIds: [ids.max] });
    await task("Für Tom", { due: { date: "2030-01-15", time: null }, assigneeIds: [ids.tom] });
    await t.prisma.notification.deleteMany();

    // The first notification of the run cannot be stored; whose it is depends on the order.
    const notifications = t.app.get(NotificationsService);
    const failing = vi.spyOn(notifications, "notify").mockRejectedValueOnce(new Error("boom"));
    try {
      expect(await dueNotices.check(at("06:00"))).toBe(1);
    } finally {
      failing.mockRestore();
    }
    const first = [...(await told("max")), ...(await told("tom"))];
    expect(first).toHaveLength(1);

    // The user it failed for was not marked as served: the next run makes up for it.
    expect(await dueNotices.check(at("07:00"))).toBe(1);
    expect(await told("max")).toEqual(["DUE_TODAY Für Max (-)"]);
    expect(await told("tom")).toEqual(["DUE_TODAY Für Tom (-)"]);
  });

  it("does not walk through old overdue tasks again every morning", async () => {
    for (const n of [1, 2, 3]) {
      await task(`Alt ${String(n)}`, {
        due: { date: `2030-01-0${String(n)}`, time: null },
        assigneeIds: [ids.max],
      });
    }
    await t.prisma.notification.deleteMany();
    // The first check tells about all of them, once.
    expect(await dueNotices.check(at("06:00", "2030-01-10"))).toBe(3);

    const notifications = t.app.get(NotificationsService);
    const calls = vi.spyOn(notifications, "notify");
    try {
      expect(await dueNotices.check(at("06:00", "2030-01-11"))).toBe(0);
      expect(calls).not.toHaveBeenCalled();
      // A task that became overdue since is found.
      await task("Neu überfällig", {
        due: { date: "2030-01-11", time: null },
        assigneeIds: [ids.max],
      });
      // (Creating the task told Max that it was assigned; that is not the check.)
      calls.mockClear();
      expect(await dueNotices.check(at("06:00", "2030-01-12"))).toBe(1);
      expect(calls).toHaveBeenCalledTimes(1);
    } finally {
      calls.mockRestore();
    }
    expect((await told("max"))[0]).toBe("OVERDUE Neu überfällig (-)");
  });
});

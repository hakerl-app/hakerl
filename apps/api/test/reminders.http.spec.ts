import type { NotificationInfo, ReminderInfo } from "@hakerl/shared";
import { Logger } from "@nestjs/common";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { QueueService } from "../src/queue/queue.service.js";
import { REMINDERS_DUE_JOB } from "../src/reminders/reminders.delivery.js";
import { RemindersService } from "../src/reminders/reminders.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Reminders (A4, spec 4.2) belong to the user who sets them.
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access, Chef is the admin.
// Everybody lives in Europe/Vienna unless a test says otherwise.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let t: TestApp;
let reminders: RemindersService;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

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
  const task = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title: "Router tauschen" })
    .expect(201);
  taskId = task.body.id;
  // Sharing the project told Max and Tom about it (D3); these tests are about reminders.
  await t.prisma.notification.deleteMany();
});

afterAll(async () => {
  await t.close();
});

const remind = (who: Who, body: object, task = taskId) =>
  post(t.app, `/api/tasks/${task}/reminders`).set("Cookie", cookies[who]).send(body);

async function reminder(who: Who, body: object): Promise<ReminderInfo> {
  return (await remind(who, body).expect(201)).body as ReminderInfo;
}

async function list(who: Who): Promise<ReminderInfo[]> {
  const response = await get(t.app, `/api/tasks/${taskId}/reminders`)
    .set("Cookie", cookies[who])
    .expect(200);
  return response.body as ReminderInfo[];
}

async function notifications(who: Who): Promise<NotificationInfo[]> {
  const response = await get(t.app, "/api/notifications").set("Cookie", cookies[who]).expect(200);
  return response.body as NotificationInfo[];
}

const setDue = (due: object | null) =>
  patch(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).send({ due }).expect(200);

const absolute = (date: string, time: string) => ({ kind: "ABSOLUTE", at: { date, time } });
const relative = (offsetMinutes: number) => ({ kind: "RELATIVE", offsetMinutes });

describe("setting reminders (A4)", () => {
  it("stores a point in time on the clocks of the user who sets it", async () => {
    const created = await reminder("max", absolute("2030-01-15", "09:30"));
    // 09:30 in Vienna is 08:30 UTC in winter.
    expect(created).toMatchObject({
      taskId,
      kind: "ABSOLUTE",
      offsetMinutes: null,
      remindAt: "2030-01-15T08:30:00.000Z",
      status: "PENDING",
    });
  });

  it("allows several reminders per task and shows each user only their own", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    await reminder("max", absolute("2030-01-10", "08:00"));
    await reminder("anna", absolute("2030-02-01", "12:00"));
    expect((await list("max")).map((entry) => entry.remindAt)).toEqual([
      "2030-01-10T07:00:00.000Z",
      "2030-01-15T08:30:00.000Z",
    ]);
    expect((await list("anna")).map((entry) => entry.remindAt)).toEqual([
      "2030-02-01T11:00:00.000Z",
    ]);
    expect(await list("tom")).toEqual([]);
  });

  it("refuses a point in time that is already over", async () => {
    const response = await remind("anna", absolute("2020-01-01", "09:00")).expect(400);
    expect(response.body).toMatchObject({ code: "REMINDER_IN_PAST" });
    expect(await list("anna")).toEqual([]);
  });

  it("limits the reminders of one user on one task", async () => {
    for (let day = 1; day <= 10; day += 1) {
      await reminder("anna", absolute(`2030-01-${String(day).padStart(2, "0")}`, "09:00"));
    }
    const response = await remind("anna", absolute("2030-01-11", "09:00")).expect(400);
    expect(response.body).toMatchObject({ code: "TOO_MANY_REMINDERS", max: 10 });
    // The limit is per person.
    await reminder("tom", absolute("2030-01-11", "09:00"));
  });

  it("removes an own reminder", async () => {
    const created = await reminder("anna", absolute("2030-01-15", "09:30"));
    await del(t.app, `/api/reminders/${created.id}`).set("Cookie", cookies.anna).expect(204);
    expect(await list("anna")).toEqual([]);
    await del(t.app, `/api/reminders/${created.id}`).set("Cookie", cookies.anna).expect(404);
  });
});

describe("reminders relative to the due date (A4, SPEC 4.2)", () => {
  it("counts back from the due time", async () => {
    await setDue({ date: "2030-01-15", time: "14:00" });
    expect(await reminder("anna", relative(60))).toMatchObject({
      kind: "RELATIVE",
      offsetMinutes: 60,
      remindAt: "2030-01-15T12:00:00.000Z",
      status: "PENDING",
    });
    expect((await reminder("anna", relative(0))).remindAt).toBe("2030-01-15T13:00:00.000Z");
    expect((await reminder("anna", relative(24 * 60))).remindAt).toBe("2030-01-14T13:00:00.000Z");
  });

  it("counts from 09:00 of its owner when the due date has no time", async () => {
    await setDue({ date: "2030-01-15", time: null });
    expect((await reminder("anna", relative(0))).remindAt).toBe("2030-01-15T08:00:00.000Z");
    expect((await reminder("anna", relative(60))).remindAt).toBe("2030-01-15T07:00:00.000Z");
  });

  it("waits for a due date, follows it when it moves and rests when it goes", async () => {
    const created = await reminder("max", relative(60));
    expect(created).toMatchObject({ remindAt: null, status: "PENDING" });

    await setDue({ date: "2030-01-15", time: "14:00" });
    expect(await list("max")).toMatchObject([
      { remindAt: "2030-01-15T12:00:00.000Z", status: "PENDING" },
    ]);
    await setDue({ date: "2030-03-01", time: "10:00" });
    expect(await list("max")).toMatchObject([
      { remindAt: "2030-03-01T08:00:00.000Z", status: "PENDING" },
    ]);
    await setDue(null);
    expect(await list("max")).toMatchObject([{ remindAt: null, status: "PENDING" }]);
  });

  it("expires at once when its time is already over, and wakes up with a later due date", async () => {
    const soon = new Date(Date.now() + 30 * MINUTE);
    const [date, time] = [soon.toISOString().slice(0, 10), soon.toISOString().slice(11, 16)];
    // Anna lives in UTC for this test, so the clock time above is hers.
    await patch(t.app, "/api/profile")
      .set("Cookie", cookies.anna)
      .send({ timezone: "UTC" })
      .expect(200);
    cookies.anna = await t.login("anna@example.com");
    await setDue({ date, time });
    // One hour before a task that is due in half an hour: that moment has passed.
    expect(await reminder("anna", relative(60))).toMatchObject({ status: "EXPIRED" });
    expect(await reminders.deliverDue()).toBe(0);
    expect(await notifications("anna")).toEqual([]);

    await setDue({ date: "2030-01-15", time: "14:00" });
    expect(await list("anna")).toMatchObject([
      { remindAt: "2030-01-15T13:00:00.000Z", status: "PENDING" },
    ]);
  });

  it("fires again for a new due date after it had fired for the old one", async () => {
    await setDue({ date: "2030-01-15", time: "14:00" });
    await reminder("anna", relative(60));
    expect(await reminders.deliverDue(new Date("2030-01-15T12:00:00.000Z"))).toBe(1);
    expect(await list("anna")).toMatchObject([{ status: "SENT" }]);

    // Changing something else leaves a sent reminder alone.
    await patch(t.app, `/api/tasks/${taskId}`)
      .set("Cookie", cookies.anna)
      .send({ title: "Router tauschen (neu)" })
      .expect(200);
    expect(await list("anna")).toMatchObject([{ status: "SENT" }]);

    await setDue({ date: "2030-02-01", time: "14:00" });
    expect(await list("anna")).toMatchObject([
      { remindAt: "2030-02-01T12:00:00.000Z", status: "PENDING" },
    ]);
    expect(await reminders.deliverDue(new Date("2030-02-01T12:00:00.000Z"))).toBe(1);
    expect(await notifications("anna")).toHaveLength(2);
  });

  it("moves with the time zone of its owner when the due date has no time", async () => {
    await setDue({ date: "2030-01-15", time: null });
    await reminder("max", relative(0));
    await reminder("anna", relative(0));
    await patch(t.app, "/api/profile")
      .set("Cookie", cookies.max)
      .send({ timezone: "America/New_York" })
      .expect(200);
    // 09:00 in New York is 14:00 UTC; Anna's reminder stays at 09:00 in Vienna.
    expect((await list("max"))[0]?.remindAt).toBe("2030-01-15T14:00:00.000Z");
    expect((await list("anna"))[0]?.remindAt).toBe("2030-01-15T08:00:00.000Z");
  });

  it("moves with the time zone also while the task is in the trash", async () => {
    await setDue({ date: "2030-01-15", time: null });
    await reminder("max", relative(0));
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    await patch(t.app, "/api/profile")
      .set("Cookie", cookies.max)
      .send({ timezone: "America/New_York" })
      .expect(200);
    await post(t.app, `/api/tasks/${taskId}/restore`).set("Cookie", cookies.anna).expect(200);
    // Back from the trash, the reminder is at 09:00 on Max's new clocks.
    expect(await list("max")).toMatchObject([
      { remindAt: "2030-01-15T14:00:00.000Z", status: "PENDING" },
    ]);
  });

  it("keeps the outcome of a handled reminder whose new time is over as well", async () => {
    // Due long ago: one reminder went out then, the other one expired.
    await setDue({ date: "2020-01-15", time: null });
    const sent = await reminder("max", relative(0));
    const expired = await reminder("max", relative(60));
    const handledAt = new Date("2020-01-15T08:00:00.000Z");
    await t.prisma.reminder.update({ where: { id: sent.id }, data: { status: "SENT", handledAt } });
    await t.prisma.reminder.update({ where: { id: expired.id }, data: { handledAt } });
    await t.prisma.notification.create({
      data: {
        userId: ids.max,
        type: "REMINDER",
        taskId,
        title: "Router tauschen",
        reminderId: sent.id,
      },
    });

    await patch(t.app, "/api/profile")
      .set("Cookie", cookies.max)
      .send({ timezone: "America/New_York" })
      .expect(200);
    // The times follow the new zone; what happened stays as it was.
    expect(
      await t.prisma.reminder.findMany({
        orderBy: { remindAt: "asc" },
        select: { remindAt: true, status: true, handledAt: true },
      }),
    ).toEqual([
      { remindAt: new Date("2020-01-15T13:00:00.000Z"), status: "EXPIRED", handledAt },
      { remindAt: new Date("2020-01-15T14:00:00.000Z"), status: "SENT", handledAt },
    ]);
    expect(await t.prisma.notification.count({ where: { reminderId: sent.id } })).toBe(1);
  });
});

describe("delivery: exactly one notification per due reminder (A4)", () => {
  const at = new Date("2030-01-15T08:30:00.000Z");

  it("notifies the owner once the time has come, not before", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    expect(await reminders.deliverDue(new Date(at.getTime() - MINUTE))).toBe(0);
    expect(await notifications("max")).toEqual([]);

    expect(await reminders.deliverDue(at)).toBe(1);
    expect(await notifications("max")).toMatchObject([
      { type: "REMINDER", taskId, title: "Router tauschen", readAt: null },
    ]);
    expect(await list("max")).toMatchObject([{ status: "SENT" }]);
    // Nobody else hears about it.
    expect(await notifications("anna")).toEqual([]);
    expect(await notifications("tom")).toEqual([]);
  });

  it("never notifies twice, however often the job runs", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    expect(await reminders.deliverDue(at)).toBe(1);
    expect(await reminders.deliverDue(at)).toBe(0);
    expect(await reminders.deliverDue(new Date(at.getTime() + DAY))).toBe(0);
    expect(await notifications("max")).toHaveLength(1);
  });

  it("delivers after a restart of the service what came due while it was down", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    await reminder("anna", absolute("2030-01-15", "09:45"));
    // The service was down from before 09:30 until 11:00; a new process starts.
    const restarted = await createTestApp();
    try {
      const service = restarted.app.get(RemindersService);
      expect(await service.deliverDue(new Date("2030-01-15T10:00:00.000Z"))).toBe(2);
      expect(await service.deliverDue(new Date("2030-01-15T10:01:00.000Z"))).toBe(0);
    } finally {
      await restarted.close();
    }
    // And the first process, had it kept running, finds nothing left to do.
    expect(await reminders.deliverDue(new Date("2030-01-15T10:02:00.000Z"))).toBe(0);
    expect(await notifications("max")).toHaveLength(1);
    expect(await notifications("anna")).toHaveLength(1);
  });

  it("notifies once when several servers run the job at the same moment", async () => {
    for (const who of ["anna", "max", "tom"] as const) {
      await reminder(who, absolute("2030-01-15", "09:30"));
    }
    const second = await createTestApp();
    try {
      const other = second.app.get(RemindersService);
      const counts = await Promise.all([
        reminders.deliverDue(at),
        other.deliverDue(at),
        reminders.deliverDue(at),
        other.deliverDue(at),
      ]);
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(3);
    } finally {
      await second.close();
    }
    expect(await t.prisma.notification.count()).toBe(3);
    for (const who of ["anna", "max", "tom"] as const) {
      expect(await notifications(who)).toHaveLength(1);
    }
  });

  it("works through a long backlog in portions, each reminder once", async () => {
    await t.prisma.reminder.createMany({
      data: Array.from({ length: 130 }, (_, index) => ({
        taskId,
        userId: ids.max,
        kind: "ABSOLUTE" as const,
        remindAt: new Date(at.getTime() - index * MINUTE),
      })),
    });
    expect(await reminders.deliverDue(at)).toBe(130);
    expect(await t.prisma.notification.count()).toBe(130);
    expect(await t.prisma.reminder.count({ where: { status: "SENT" } })).toBe(130);
    expect(await reminders.deliverDue(at)).toBe(0);
  });

  it("leaves the rest for the next run when its time is used up", async () => {
    await t.prisma.reminder.createMany({
      data: Array.from({ length: 60 }, () => ({
        taskId,
        userId: ids.max,
        kind: "ABSOLUTE" as const,
        remindAt: at,
      })),
    });
    // No time at all: nothing is taken, nothing is lost.
    expect(await reminders.deliverDue(at, 0)).toBe(0);
    expect(await reminders.deliverDue(at)).toBe(60);
  });

  it("delivers a waiting reminder that still carries an earlier notification", async () => {
    await setDue({ date: "2030-01-15", time: "14:00" });
    const again = await reminder("anna", relative(60));
    expect(await reminders.deliverDue(new Date("2030-01-15T12:00:00.000Z"))).toBe(1);
    // As if the due date had been moved in the very moment of the delivery: the reminder
    // waits again, and the notification of the first firing still points to it.
    await t.prisma.reminder.update({
      where: { id: again.id },
      data: { status: "PENDING", handledAt: null, remindAt: new Date("2030-02-01T12:00:00.000Z") },
    });
    expect(await t.prisma.notification.count({ where: { reminderId: again.id } })).toBe(1);

    const later = new Date("2030-02-01T12:00:00.000Z");
    expect(await reminders.deliverDue(later)).toBe(1);
    expect(await reminders.deliverDue(later)).toBe(0);
    expect(await notifications("anna")).toHaveLength(2);
    expect(await list("anna")).toMatchObject([{ status: "SENT" }]);
  });

  it("is not held up by one reminder that cannot be delivered", async () => {
    const broken = await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Kaputt" })
      .expect(201);
    await remind("max", absolute("2030-01-15", "09:00"), broken.body.id).expect(201);
    await reminder("max", absolute("2030-01-15", "09:10"));
    await reminder("tom", absolute("2030-01-15", "09:20"));
    // The database refuses the notification for one task, whatever the reason.
    await t.prisma.$executeRawUnsafe(`
      CREATE FUNCTION refuse_broken() RETURNS trigger AS $$
      BEGIN
        IF NEW.title = 'Kaputt' THEN RAISE EXCEPTION 'refused for the test'; END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await t.prisma.$executeRawUnsafe(
      `CREATE TRIGGER refuse_broken BEFORE INSERT ON notifications
       FOR EACH ROW EXECUTE FUNCTION refuse_broken()`,
    );
    const logged = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      // The oldest reminder fails; the two after it still go out, and the failure is logged.
      expect(await reminders.deliverDue(at)).toBe(2);
      expect(await notifications("max")).toHaveLength(1);
      expect(await notifications("tom")).toHaveLength(1);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(await t.prisma.reminder.count({ where: { status: "PENDING" } })).toBe(1);
      // The next run tries again, and again without stopping.
      expect(await reminders.deliverDue(at)).toBe(0);
    } finally {
      logged.mockRestore();
      await t.prisma.$executeRawUnsafe(`DROP TRIGGER refuse_broken ON notifications`);
      await t.prisma.$executeRawUnsafe(`DROP FUNCTION refuse_broken()`);
    }
    // Once the cause is gone, the reminder goes out after all.
    expect(await reminders.deliverDue(at)).toBe(1);
    expect(await notifications("max")).toHaveLength(2);
  });

  it("stays silent for a task that is done or in the trash", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    await patch(t.app, `/api/tasks/${taskId}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    expect(await reminders.deliverDue(at)).toBe(0);
    expect(await list("max")).toMatchObject([{ status: "EXPIRED" }]);

    const other = await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Gelöschte Aufgabe" })
      .expect(201);
    await remind("max", absolute("2030-01-15", "09:30"), other.body.id).expect(201);
    await del(t.app, `/api/tasks/${other.body.id}`).set("Cookie", cookies.anna).expect(204);
    expect(await reminders.deliverDue(at)).toBe(0);
    expect(await notifications("max")).toEqual([]);
  });

  it("stays silent for somebody who lost access or whose account is blocked (SPEC 4.1)", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    await reminder("tom", absolute("2030-01-15", "09:30"));
    // Max is taken out of the project; Tom's account is blocked.
    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.tom, role: "EDIT" }] })
      .expect(200);
    await patch(t.app, `/api/users/${ids.tom}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);

    expect(await reminders.deliverDue(at)).toBe(0);
    expect(await t.prisma.notification.count()).toBe(0);
    expect(
      (await t.prisma.reminder.findMany({ select: { status: true } })).map((r) => r.status),
    ).toEqual(["EXPIRED", "EXPIRED"]);
  });
});

describe("delivery through the background queue (A4)", () => {
  async function until(condition: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (!(await condition())) {
      if (Date.now() > end) throw new Error("Timed out waiting for the queue");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it("runs every minute, and a restart of the queue changes nothing", async () => {
    const queue = t.app.get(QueueService);
    await queue.start({ pollingIntervalSeconds: 0.5 });
    try {
      expect(await queue.schedules()).toContain(`${REMINDERS_DUE_JOB} * * * * *`);

      const created = await reminder("max", absolute("2030-01-15", "09:30"));
      // The moment has come.
      await t.prisma.reminder.update({
        where: { id: created.id },
        data: { remindAt: new Date(Date.now() - MINUTE) },
      });
      await queue.trigger(REMINDERS_DUE_JOB);
      await until(async () => (await t.prisma.notification.count()) === 1);

      // Stop and start again, as after a restart of the server; run the job once more.
      await queue.stop();
      await queue.start({ pollingIntervalSeconds: 0.5 });
      await queue.trigger(REMINDERS_DUE_JOB);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(await notifications("max")).toHaveLength(1);
    } finally {
      await queue.stop();
    }
  }, 60_000);
});

describe("rights (A4, SPEC 4.1)", () => {
  it("lets a reader set reminders: they are personal, the task is not changed", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    expect(await list("max")).toHaveLength(1);
  });

  it.each(["fremd", "chef"] as const)("hides the task from %s: no reminders", async (who) => {
    await remind(who, absolute("2030-01-15", "09:30")).expect(404);
    await get(t.app, `/api/tasks/${taskId}/reminders`).set("Cookie", cookies[who]).expect(404);
    expect(await t.prisma.reminder.count()).toBe(0);
  });

  it("keeps a reminder out of reach of everybody but its owner", async () => {
    const created = await reminder("max", absolute("2030-01-15", "09:30"));
    for (const who of ["anna", "tom", "fremd", "chef"] as const) {
      await del(t.app, `/api/reminders/${created.id}`).set("Cookie", cookies[who]).expect(404);
    }
    expect(await list("max")).toHaveLength(1);
  });

  it("needs a session", async () => {
    const created = await reminder("max", absolute("2030-01-15", "09:30"));
    await get(t.app, `/api/tasks/${taskId}/reminders`).expect(401);
    await post(t.app, `/api/tasks/${taskId}/reminders`)
      .send(absolute("2030-01-15", "09:30"))
      .expect(401);
    await del(t.app, `/api/reminders/${created.id}`).expect(401);
    await get(t.app, "/api/notifications").expect(401);
  });

  it("refuses reminders on a task in the trash", async () => {
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    await remind("anna", absolute("2030-01-15", "09:30")).expect(404);
  });
});

describe("notifications (SPEC 7)", () => {
  const at = new Date("2030-01-15T08:30:00.000Z");

  it("lists the newest first and marks one as read, once", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    await reminders.deliverDue(at);
    await reminder("max", absolute("2030-01-16", "09:30"));
    await reminders.deliverDue(new Date(at.getTime() + DAY));
    const [newest, oldest] = await notifications("max");
    expect(newest && oldest && newest.createdAt >= oldest.createdAt).toBe(true);

    const read = await post(t.app, `/api/notifications/${newest?.id ?? ""}/read`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(read.body.readAt).toEqual(expect.any(String));
    const again = await post(t.app, `/api/notifications/${newest?.id ?? ""}/read`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(again.body.readAt).toBe(read.body.readAt);
    expect((await notifications("max")).map((entry) => entry.readAt !== null)).toEqual([
      true,
      false,
    ]);
  });

  it("keeps notifications from everybody but their owner", async () => {
    await reminder("max", absolute("2030-01-15", "09:30"));
    await reminders.deliverDue(at);
    const [own] = await notifications("max");
    for (const who of ["anna", "tom", "fremd", "chef"] as const) {
      expect(await notifications(who)).toEqual([]);
      await post(t.app, `/api/notifications/${own?.id ?? ""}/read`)
        .set("Cookie", cookies[who])
        .expect(404);
    }
    await post(t.app, `/api/notifications/${own?.id ?? ""}/read`).expect(401);
    expect((await notifications("max"))[0]?.readAt).toBeNull();
  });

  it("hides a notification while its task is out of reach (SPEC 4.1)", async () => {
    // Only what reminders told: sharing the project again tells Max about that as well (D3).
    const reminded = async (who: Who) =>
      (await notifications(who)).filter((entry) => entry.type === "REMINDER");
    await reminder("max", absolute("2030-01-15", "09:30"));
    await reminder("tom", absolute("2030-01-15", "09:30"));
    expect(await reminders.deliverDue(at)).toBe(2);
    const [own] = await reminded("max");
    expect(own).toMatchObject({ taskId, title: "Router tauschen" });
    const markRead = () =>
      post(t.app, `/api/notifications/${own?.id ?? ""}/read`).set("Cookie", cookies.max);
    const shareWith = (users: object[]) =>
      put(t.app, `/api/projects/${projectId}/shares`)
        .set("Cookie", cookies.anna)
        .send({ users })
        .expect(200);
    const tom = { userId: ids.tom, role: "EDIT" };

    // Max is taken out of the project: the task and its title are gone for him.
    await shareWith([tom]);
    expect(await reminded("max")).toEqual([]);
    await markRead().expect(404);
    expect(await reminded("tom")).toHaveLength(1);
    // With access the notification is back.
    await shareWith([tom, { userId: ids.max, role: "READ" }]);
    expect(await reminded("max")).toHaveLength(1);

    // In the trash the task is out of reach for everybody; restored, it is back.
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    expect(await reminded("max")).toEqual([]);
    expect(await reminded("tom")).toEqual([]);
    await markRead().expect(404);
    await post(t.app, `/api/tasks/${taskId}/restore`).set("Cookie", cookies.anna).expect(200);
    expect(await reminded("tom")).toHaveLength(1);
    expect((await markRead().expect(200)).body.readAt).toEqual(expect.any(String));
  });
});

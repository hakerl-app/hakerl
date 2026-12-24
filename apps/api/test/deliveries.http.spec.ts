import { Logger } from "@nestjs/common";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CHANNEL_DELIVERIES_JOB } from "../src/channels/deliveries.job.js";
import { DeliveriesService, RETRY_MINUTES } from "../src/channels/deliveries.service.js";
import {
  ChannelNotSetUpError,
  Mailer,
  type MailMessage,
  SendFailure,
} from "../src/channels/senders.js";
import { LiveEventsService } from "../src/live/live-events.service.js";
import { QueueService } from "../src/queue/queue.service.js";
import { createTestApp, del, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The way out for e-mail and push (D4, D5): what waits is sent once, tried again after a
// failure, given up after five attempts, and checked again right before it goes. A fake takes
// the place of the mail server and records every mail.

class FakeMailer extends Mailer {
  readonly sent: MailMessage[] = [];
  /** Addresses whose mails fail, and how. */
  readonly failing = new Map<string, Error>();
  /** Runs once, while the next mail is on its way: a slow mail server. */
  whileSending: (() => Promise<unknown>) | null = null;
  async send(message: MailMessage): Promise<void> {
    const failure = this.failing.get(message.to);
    if (failure) throw failure;
    const meanwhile = this.whileSending;
    this.whileSending = null;
    if (meanwhile) await meanwhile();
    this.sent.push(message);
  }
}

let t: TestApp;
const mailer = new FakeMailer();
let deliveries: DeliveriesService;
type Who = "anna" | "max" | "tom";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
const NOW = new Date("2030-01-15T08:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

beforeAll(async () => {
  t = await createTestApp((builder) => builder.overrideProvider(Mailer).useValue(mailer));
  deliveries = t.app.get(DeliveriesService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailer.sent.length = 0;
  mailer.failing.clear();
  mailer.whileSending = null;
  for (const who of ["anna", "max", "tom"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  // The admin has set up e-mail: the entries it needs are there.
  await t.prisma.systemSetting.create({ data: { key: "mail", value: {} } });
  await t.prisma.systemSetting.create({
    data: { key: "app", value: { publicUrl: "https://hakerl.example.at" } },
  });
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  for (const who of ["max", "tom"] as const) {
    await put(t.app, "/api/notifications/settings")
      .set("Cookie", cookies[who])
      .send({ types: { ASSIGNED: { email: true } } })
      .expect(200);
  }
  await t.prisma.notificationDelivery.deleteMany();
});

afterAll(async () => {
  await t.close();
});

/** Anna makes these people responsible for a new task; each gets one mail waiting. */
async function assign(title: string, people: Who[]): Promise<string> {
  return (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title, assigneeIds: people.map((who) => ids[who]) })
      .expect(201)
  ).body.id as string;
}

const rows = (who: Who) =>
  t.prisma.notificationDelivery.findMany({
    where: { notification: { userId: ids[who] } },
    select: { state: true, attempts: true, nextAttemptAt: true, lastError: true, sentAt: true },
  });

describe("the way out for e-mail (D4)", () => {
  it("sends a waiting mail once, also when two runs meet", async () => {
    await assign("Router tauschen", ["max"]);
    expect(await rows("max")).toMatchObject([{ state: "PENDING", attempts: 0 }]);
    const [first, second] = await Promise.all([deliveries.run(NOW), deliveries.run(NOW)]);
    expect(first.sent + second.sent).toBe(1);
    expect(await deliveries.run(later(10))).toEqual({
      sent: 0,
      skipped: 0,
      retried: 0,
      failed: 0,
    });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe("max@example.com");
    expect(mailer.sent[0]?.subject).toBe("Hakerl: anna hat dir „Router tauschen“ zugewiesen");
    expect(await rows("max")).toMatchObject([{ state: "SENT", attempts: 1, sentAt: NOW }]);
  });

  it("does not send what another run took over once the hold of a slow run ran out", async () => {
    await assign("Router tauschen", ["max", "tom"]);
    // The first mail takes longer than the hold of five minutes: a second run takes over
    // the other mail meanwhile, and sends it.
    mailer.whileSending = () => deliveries.run(later(5));
    await deliveries.run(NOW);
    expect(mailer.sent.map((mail) => mail.to).sort()).toEqual([
      "max@example.com",
      "tom@example.com",
    ]);
    expect(await rows("max")).toMatchObject([{ state: "SENT" }]);
    expect(await rows("tom")).toMatchObject([{ state: "SENT" }]);
  });

  it("sends at once what waits for the daily mail of somebody who chose „Sofort“", async () => {
    // Stored for the daily mail while the switch back to "Sofort" was being saved.
    await assign("Router tauschen", ["max"]);
    await t.prisma.notificationDelivery.updateMany({ data: { state: "DIGEST" } });
    expect(await deliveries.run(NOW)).toMatchObject({ sent: 1 });
    expect(mailer.sent.map((mail) => mail.to)).toEqual(["max@example.com"]);
  });

  it("puts the notifications of one user from one run into one mail", async () => {
    await assign("Router tauschen", ["max"]);
    await assign("Angebot <schreiben>", ["max"]);
    await deliveries.run(NOW);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.subject).toBe("Hakerl: 2 neue Benachrichtigungen");
    expect(mailer.sent[0]?.text).toContain("„Angebot <schreiben>“");
    // What came from a user is never markup in the HTML part.
    expect(mailer.sent[0]?.html).toContain("Angebot &lt;schreiben&gt;");
  });

  it("tries again after 1, 5, 30 and 120 minutes, then gives up with one line in the log", async () => {
    const warn = vi.spyOn(Logger.prototype, "warn");
    mailer.failing.set("max@example.com", new SendFailure("SMTP 451"));
    await assign("Geheimer Titel", ["max"]);
    let clock = NOW;
    for (const [index, minutes] of RETRY_MINUTES.entries()) {
      expect(await deliveries.run(clock)).toMatchObject({ retried: 1 });
      const [row] = await rows("max");
      expect(row).toMatchObject({ state: "PENDING", attempts: index + 1, lastError: "SMTP 451" });
      expect(row?.nextAttemptAt).toEqual(new Date(clock.getTime() + minutes * 60_000));
      // Not before its time.
      expect(await deliveries.run(new Date(clock.getTime() + minutes * 60_000 - 1000))).toEqual({
        sent: 0,
        skipped: 0,
        retried: 0,
        failed: 0,
      });
      clock = new Date(clock.getTime() + minutes * 60_000);
    }
    expect(await deliveries.run(clock)).toMatchObject({ failed: 1 });
    expect(await rows("max")).toMatchObject([{ state: "FAILED", attempts: 5 }]);
    const lines = warn.mock.calls.map((call) => String(call[0]));
    const given = lines.filter((line) => line.includes("failed for good"));
    expect(given).toHaveLength(1);
    expect(given[0]).toContain("SMTP 451");
    // No content and no address in the log.
    expect(given[0]).not.toContain("Geheimer Titel");
    expect(given[0]).not.toContain("max@example.com");
    expect(mailer.sent).toEqual([]);
    warn.mockRestore();
  });

  it("records any other error by its name only", async () => {
    mailer.failing.set("max@example.com", new TypeError("max@example.com Geheimer Titel"));
    await assign("Geheimer Titel", ["max"]);
    await deliveries.run(NOW);
    expect(await rows("max")).toMatchObject([{ state: "PENDING", lastError: "TypeError" }]);
  });

  it("does not let the failure of one mail hold up the next", async () => {
    mailer.failing.set("max@example.com", new SendFailure("timeout"));
    await assign("Router tauschen", ["max", "tom"]);
    expect(await deliveries.run(NOW)).toMatchObject({ sent: 1, retried: 1 });
    expect(mailer.sent.map((mail) => mail.to)).toEqual(["tom@example.com"]);
  });

  it("leaves out a mail when the channel is not set up, without trying again", async () => {
    mailer.failing.set("max@example.com", new ChannelNotSetUpError("EMAIL"));
    await assign("Router tauschen", ["max"]);
    expect(await deliveries.run(NOW)).toMatchObject({ skipped: 1 });
    expect(await rows("max")).toMatchObject([{ state: "SKIPPED", lastError: "not set up" }]);
  });
});

describe("the check right before sending (D4, D5, SPEC 4.1)", () => {
  const skippedFor = async (reason: string) => {
    expect(await deliveries.run(NOW)).toMatchObject({ sent: 0, skipped: 1 });
    expect(await rows("max")).toMatchObject([{ state: "SKIPPED", lastError: reason }]);
    expect(mailer.sent).toEqual([]);
  };

  it("sends nothing about a project the person cannot see any more", async () => {
    await assign("Router tauschen", ["max"]);
    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.tom, role: "EDIT" }] })
      .expect(200);
    await skippedFor("not visible");
  });

  it("sends nothing about a task in the trash", async () => {
    const id = await assign("Router tauschen", ["max"]);
    await del(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).expect(204);
    await skippedFor("not visible");
  });

  it("sends nothing to a locked account", async () => {
    await assign("Router tauschen", ["max"]);
    await t.prisma.user.update({ where: { id: ids.max }, data: { disabledAt: new Date() } });
    await skippedFor("account locked");
  });

  it("sends nothing about the AI budget to an admin who became a member", async () => {
    await t.prisma.user.update({ where: { id: ids.max }, data: { role: "ADMIN" } });
    const notification = await t.prisma.notification.create({
      data: { userId: ids.max, type: "AI_BUDGET_WARNING", title: "Budget der KI" },
    });
    await t.prisma.notificationDelivery.create({
      data: { notificationId: notification.id, channel: "EMAIL", nextAttemptAt: NOW },
    });
    await t.prisma.user.update({ where: { id: ids.max }, data: { role: "MEMBER" } });
    expect(await deliveries.run(NOW)).toMatchObject({ sent: 0, skipped: 1 });
    expect(mailer.sent).toEqual([]);
  });

  it("sends nothing the person has read at the bell already", async () => {
    await assign("Router tauschen", ["max"]);
    await post(t.app, "/api/notifications/read-all").set("Cookie", cookies.max).expect(200);
    await skippedFor("read already");
  });

  it("leaves out a push message when the person's device is gone meanwhile", async () => {
    await t.prisma.systemSetting.create({
      data: {
        key: "push",
        value: { enabled: true, publicKey: "k", privateSealed: "k", subject: "mailto:a@b.at" },
      },
    });
    const session = await t.prisma.session.findFirstOrThrow({ where: { userId: ids.max } });
    await t.prisma.pushSubscription.create({
      data: {
        userId: ids.max,
        sessionId: session.id,
        endpoint: "https://fcm.googleapis.com/fcm/send/max",
        p256dh: "p".repeat(87),
        auth: "a".repeat(22),
      },
    });
    await put(t.app, "/api/notifications/settings")
      .set("Cookie", cookies.max)
      .send({ types: { COMMENT: { email: false } } })
      .expect(200);
    const id = await assign("Router tauschen", []);
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.anna)
      .send({ assigneeIds: [ids.max] })
      .expect(200);
    await t.prisma.notificationDelivery.deleteMany({ where: { channel: "EMAIL" } });
    // Signed out on that device before the message goes.
    await t.prisma.pushSubscription.deleteMany();
    expect(await deliveries.run(NOW)).toMatchObject({ skipped: 1 });
    expect(await rows("max")).toMatchObject([{ state: "SKIPPED", lastError: "no device" }]);
  });
});

describe("the job (D4, D5)", () => {
  it("runs every minute and starts at once after new notifications", async () => {
    const queue = t.app.get(QueueService);
    expect(queue.jobNames).toContain(CHANNEL_DELIVERIES_JOB);
    const trigger = vi.spyOn(queue, "trigger");
    await assign("Router tauschen", ["max"]);
    await t.app.get(LiveEventsService).flush();
    await vi.waitFor(() => {
      expect(trigger).toHaveBeenCalledWith(CHANNEL_DELIVERIES_JOB);
    });
    trigger.mockRestore();
  });
});

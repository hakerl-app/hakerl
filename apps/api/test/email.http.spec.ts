import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DeliveriesService } from "../src/channels/deliveries.service.js";
import { DigestService, EMAIL_DIGEST_JOB } from "../src/channels/digest.service.js";
import { Mailer, type MailMessage } from "../src/channels/senders.js";
import { QueueService } from "../src/queue/queue.service.js";
import { RemindersService } from "../src/reminders/reminders.service.js";
import { createTestApp, del, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Notifications by e-mail (D4): at once, or as one mail a day at 07:00 on the user's clocks.
// Anna owns the project; Max and Tom may edit it; Fremd has no access. A fake takes the
// place of the mail server and records every mail.

class FakeMailer extends Mailer {
  readonly sent: MailMessage[] = [];
  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const APP = "https://hakerl.example.at";
let t: TestApp;
const mailer = new FakeMailer();
let deliveries: DeliveriesService;
let digest: DigestService;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp((builder) => builder.overrideProvider(Mailer).useValue(mailer));
  deliveries = t.app.get(DeliveriesService);
  digest = t.app.get(DigestService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailer.sent.length = 0;
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: `${who.slice(0, 1).toUpperCase()}${who.slice(1)}`,
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  // The admin has set up the mail server and the address of the app.
  await t.prisma.systemSetting.create({
    data: {
      key: "mail",
      value: {
        host: "mail.example.at",
        port: 587,
        security: "STARTTLS",
        user: null,
        passwordSealed: null,
        passwordHint: null,
        fromName: "Hakerl",
        fromAddress: "hakerl@example.at",
      },
    },
  });
  await t.prisma.systemSetting.create({ data: { key: "app", value: { publicUrl: APP } } });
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
  await t.prisma.notification.deleteMany();
});

afterAll(async () => {
  await t.close();
});

/** Switches e-mail on for these kinds, and sets the mode. */
async function wantsMail(who: Who, types: string[], emailMode?: "INSTANT" | "DAILY") {
  await put(t.app, "/api/notifications/settings")
    .set("Cookie", cookies[who])
    .send({
      types: Object.fromEntries(types.map((type) => [type, { email: true }])),
      ...(emailMode ? { emailMode } : {}),
    })
    .expect(200);
}

async function task(title: string, extra: object = {}, who: Who = "anna"): Promise<string> {
  return (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies[who])
      .send({ title, ...extra })
      .expect(201)
  ).body.id as string;
}

const mailsTo = (who: Who) => mailer.sent.filter((mail) => mail.to === `${who}@example.com`);

describe("e-mail at once (D4)", () => {
  it("sends an assignment to the sign-in address, with title and link, not to who did it", async () => {
    await wantsMail("max", ["ASSIGNED"]);
    await wantsMail("anna", ["ASSIGNED"]);
    const id = await task("Router tauschen", { assigneeIds: [ids.max, ids.anna] });
    expect(await deliveries.run()).toMatchObject({ sent: 1 });
    expect(mailsTo("anna")).toEqual([]);
    const [mail] = mailsTo("max");
    expect(mail?.subject).toBe("Hakerl: Anna hat dir „Router tauschen“ zugewiesen");
    const notification = await t.prisma.notification.findFirstOrThrow({
      where: { userId: ids.max },
    });
    expect(mail?.text).toContain(`${APP}/tasks/${id}?notification=${notification.id}`);
    expect(mail?.text).toContain(`${APP}/settings/notifications`);
    expect(mail?.html).toContain(`href="${APP}/tasks/${id}?notification=${notification.id}"`);
  });

  it("sends nothing while e-mail is off, as it is at first", async () => {
    await task("Router tauschen", { assigneeIds: [ids.max] });
    await deliveries.run();
    expect(mailer.sent).toEqual([]);
    expect(await t.prisma.notificationDelivery.count()).toBe(0);
  });

  it("puts two events of one run into one mail", async () => {
    await wantsMail("max", ["ASSIGNED", "COMMENT"]);
    const id = await task("Router tauschen", { assigneeIds: [ids.max] });
    await post(t.app, `/api/tasks/${id}/comments`)
      .set("Cookie", cookies.tom)
      .send({ body: "Erledige ich morgen." })
      .expect(201);
    await deliveries.run();
    expect(mailsTo("max")).toHaveLength(1);
    expect(mailsTo("max")[0]?.subject).toBe("Hakerl: 2 neue Benachrichtigungen");
  });

  it("sends nothing to a locked account", async () => {
    await wantsMail("max", ["ASSIGNED"]);
    await task("Router tauschen", { assigneeIds: [ids.max] });
    await t.prisma.user.update({ where: { id: ids.max }, data: { disabledAt: new Date() } });
    await deliveries.run();
    expect(mailer.sent).toEqual([]);
  });
});

describe("the daily mail at 07:00 (D4)", () => {
  // 15 January 2030: Vienna is UTC+1, New York UTC-5.
  const at = (clock: string, date = "2030-01-15") => new Date(`${date}T${clock}:00.000Z`);

  it("sends nothing at once, and one mail at 07:00 on each user's own clocks", async () => {
    await wantsMail("max", ["ASSIGNED"], "DAILY");
    await wantsMail("tom", ["ASSIGNED"], "DAILY");
    await t.prisma.user.update({
      where: { id: ids.tom },
      data: { timezone: "America/New_York" },
    });
    await task("Router tauschen", { assigneeIds: [ids.max, ids.tom] });
    await deliveries.run();
    expect(mailer.sent).toEqual([]);

    // 06:00 in Vienna, midnight in New York: not yet for either.
    expect(await digest.run(at("05:00"))).toBe(0);
    // 07:00 in Vienna: Max; still night in New York.
    expect(await digest.run(at("06:00"))).toBe(1);
    expect(mailsTo("max")).toHaveLength(1);
    expect(mailsTo("max")[0]?.subject).toBe("Hakerl: Zusammenfassung mit 1 Benachrichtigung");
    expect(mailsTo("max")[0]?.text).toContain("„Router tauschen“");
    expect(mailsTo("tom")).toEqual([]);
    // A second run of the same morning sends nothing again.
    expect(await digest.run(at("06:30"))).toBe(0);
    // 07:00 in New York.
    expect(await digest.run(at("12:00"))).toBe(1);
    expect(mailsTo("tom")).toHaveLength(1);
    expect(mailsTo("max")).toHaveLength(1);
  });

  it("leaves out what was read, what is out of sight and what is in the trash", async () => {
    await wantsMail("max", ["ASSIGNED"], "DAILY");
    await task("Gelesen", { assigneeIds: [ids.max] });
    const trashed = await task("Im Papierkorb", { assigneeIds: [ids.max] });
    await task("Sichtbar", { assigneeIds: [ids.max] });
    const read = await t.prisma.notification.findFirstOrThrow({
      where: { userId: ids.max, title: "Gelesen" },
    });
    await post(t.app, `/api/notifications/${read.id}/read`).set("Cookie", cookies.max).expect(200);
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    await digest.run(at("06:00"));
    const [mail] = mailsTo("max");
    expect(mail?.text).toContain("„Sichtbar“");
    expect(mail?.text).not.toContain("Gelesen");
    expect(mail?.text).not.toContain("Im Papierkorb");
  });

  it("sends nothing once the person cannot see the project any more", async () => {
    await wantsMail("tom", ["ASSIGNED"], "DAILY");
    await task("Geheim", { assigneeIds: [ids.tom] });
    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    expect(await digest.run(at("06:00"))).toBe(0);
    expect(mailer.sent).toEqual([]);
  });

  it("sends a reminder at once also in the daily mode", async () => {
    await wantsMail("max", ["REMINDER"], "DAILY");
    const id = await task("Router tauschen");
    await post(t.app, `/api/tasks/${id}/reminders`)
      .set("Cookie", cookies.max)
      .send({ kind: "ABSOLUTE", at: { date: "2030-01-15", time: "09:30" } })
      .expect(201);
    await t.app.get(RemindersService).deliverDue(at("08:31"));
    await deliveries.run();
    expect(mailsTo("max")).toHaveLength(1);
    expect(mailsTo("max")[0]?.subject).toBe("Hakerl: Erinnerung: „Router tauschen“");
  });

  it("has what is due today in the mail of the same morning", async () => {
    await wantsMail("max", ["DUE_TODAY"], "DAILY");
    await task("Heute fällig", {
      due: { date: "2030-01-15", time: null },
      assigneeIds: [ids.max],
    });
    expect(await digest.run(at("06:00"))).toBe(1);
    expect(mailsTo("max")[0]?.text).toContain("Heute fällig: „Heute fällig“");
  });

  it("sends what waited at once when the user goes back to „Sofort“", async () => {
    await wantsMail("max", ["ASSIGNED"], "DAILY");
    await task("Router tauschen", { assigneeIds: [ids.max] });
    await deliveries.run();
    expect(mailer.sent).toEqual([]);
    await put(t.app, "/api/notifications/settings")
      .set("Cookie", cookies.max)
      .send({ emailMode: "INSTANT" })
      .expect(200);
    await deliveries.run();
    expect(mailsTo("max")).toHaveLength(1);
  });

  it("is registered as a job that runs every hour", () => {
    expect(t.app.get(QueueService).jobNames).toContain(EMAIL_DIGEST_JOB);
  });
});

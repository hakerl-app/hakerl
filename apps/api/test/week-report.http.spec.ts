import type { WeekReport } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ChannelNotSetUpError, Mailer, type MailMessage } from "../src/channels/senders.js";
import { QueueService } from "../src/queue/queue.service.js";
import { WEEK_MAIL_JOB, WeekMailService } from "../src/reports/week-mail.service.js";
import { WeekReportService } from "../src/reports/week-report.service.js";
import { createTestApp, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The weekly report (D12): the page and the mail on Friday at 15:00. Anna owns the project,
// Max reads it, Fremd has no access. The week is 21 to 27 December 2026.

class FakeMailer extends Mailer {
  readonly sent: MailMessage[] = [];
  failure: Error | null = null;
  send(message: MailMessage): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    this.sent.push(message);
    return Promise.resolve();
  }
}

const APP = "https://hakerl.example.at";
/** An instant of the week, given in UTC; Vienna is one hour ahead. */
const at = (day: number, time: string) =>
  new Date(`2026-12-${String(day).padStart(2, "0")}T${time}:00.000Z`);
const FRIDAY = at(25, "14:00");

let t: TestApp;
const mailer = new FakeMailer();
let reports: WeekReportService;
let mails: WeekMailService;
type Who = "anna" | "max" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp((builder) => builder.overrideProvider(Mailer).useValue(mailer));
  reports = t.app.get(WeekReportService);
  mails = t.app.get(WeekMailService);
});
afterAll(() => t.close());

beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailer.sent.length = 0;
  mailer.failure = null;
  for (const who of ["anna", "max", "fremd"] as const) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: `${who.slice(0, 1).toUpperCase()}${who.slice(1)}`,
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  await t.prisma.systemSetting.create({ data: { key: "app", value: { publicUrl: APP } } });
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({ users: [{ userId: ids.max, role: "READ" }] })
    .expect(200);
});

interface Dates {
  doneAt?: Date;
  dueDate?: string;
  deadline?: string;
  assignee?: Who;
}
async function task(title: string, { doneAt, dueDate, deadline, assignee }: Dates) {
  const { id } = (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title })
      .expect(201)
  ).body as { id: string };
  const day = (value?: string) => (value ? new Date(`${value}T00:00:00.000Z`) : null);
  await t.prisma.task.update({
    where: { id },
    data: {
      done: doneAt !== undefined,
      doneAt: doneAt ?? null,
      dueDate: day(dueDate),
      deadline: day(deadline),
      ...(assignee ? { assignees: { create: { userId: ids[assignee] } } } : {}),
    },
  });
  return id;
}

const read = (who: Who, scope: "all" | "mine" = "all", week = "2026-12-23", now = FRIDAY) =>
  reports.report({ id: ids[who], timezone: "Europe/Vienna" }, { week, scope }, now);
const titles = (report: WeekReport) => ({
  done: report.done.tasks.map((entry) => entry.title),
  overdue: report.overdue.tasks.map((entry) => entry.title),
  next: report.next.tasks.map((entry) => entry.title),
});

describe("the weekly report (D12)", () => {
  it("counts from Monday to Sunday on the clocks of the reader", async () => {
    // 00:30 on Monday in Vienna is still Sunday in UTC.
    await task("Montag früh", { doneAt: at(20, "23:30") });
    await task("Sonntag spät", { doneAt: at(27, "22:59") });
    await task("Woche davor", { doneAt: at(20, "22:59") });
    await task("Woche danach", { doneAt: at(27, "23:00") });
    await task("Überfällig", { dueDate: "2026-12-24" });
    await task("Harter Termin vorbei", { dueDate: "2027-01-20", deadline: "2026-12-23" });
    await task("Heute", { dueDate: "2026-12-25" });
    await task("Montag drauf", { dueDate: "2026-12-28" });
    await task("Bis Sonntag drauf", { deadline: "2027-01-03" });
    await task("Schon früher geplant", { dueDate: "2026-12-26", deadline: "2026-12-30" });
    await task("Später", { dueDate: "2027-01-04" });
    const report = await read("anna");
    expect([report.from, report.to]).toEqual(["2026-12-21", "2026-12-27"]);
    expect(titles(report)).toEqual({
      done: ["Montag früh", "Sonntag spät"],
      overdue: ["Harter Termin vorbei", "Überfällig"],
      next: ["Montag drauf", "Schon früher geplant", "Bis Sonntag drauf"],
    });
    expect(report.done.tasks[0]).toMatchObject({
      day: "2026-12-21",
      project: { id: projectId, name: "Kunden-Onboarding" },
      customer: null,
      people: [],
    });
    // The week before: its own done tasks, overdue as of now, and nothing twice.
    expect(titles(await read("anna", "all", "2026-12-14"))).toEqual({
      done: ["Woche davor"],
      overdue: ["Harter Termin vorbei", "Überfällig"],
      next: ["Heute", "Schon früher geplant"],
    });
  });

  it("shows only what the reader can read, and on request only the own tasks", async () => {
    await task("Für Max", { doneAt: at(22, "10:00"), assignee: "max" });
    const free = await task("Für niemanden", { doneAt: at(22, "11:00") });
    const trashed = await task("Im Papierkorb", { doneAt: at(22, "12:00") });
    await t.prisma.task.update({ where: { id: trashed }, data: { deletedAt: at(22, "13:00") } });
    await t.prisma.task.update({ where: { id: free }, data: { archivedAt: at(23, "13:00") } });
    expect((await read("max")).done).toMatchObject({
      total: 2,
      tasks: [{ title: "Für Max", people: ["Max"] }, { title: "Für niemanden" }],
    });
    expect(titles(await read("max", "mine")).done).toEqual(["Für Max"]);
    // Nobody's task belongs to the owner of the project.
    expect(titles(await read("anna", "mine")).done).toEqual(["Für niemanden"]);
    expect(titles(await read("fremd"))).toEqual({ done: [], overdue: [], next: [] });
  });

  it("answers the signed-in user alone and refuses what it does not know", async () => {
    await task("Längst fällig", { dueDate: "2020-01-02" });
    const url = "/api/reports/week?week=2026-12-23&scope=all";
    await get(t.app, url).expect(401);
    const own = await get(t.app, url).set("Cookie", cookies.anna).expect(200);
    expect(titles(own.body as WeekReport).overdue).toEqual(["Längst fällig"]);
    const foreign = await get(t.app, url).set("Cookie", cookies.fremd).expect(200);
    expect(titles(foreign.body as WeekReport).overdue).toEqual([]);
    for (const query of ["week=2026-13-01&scope=all", "week=2026-12-23&scope=team", "scope=all"]) {
      await get(t.app, `/api/reports/week?${query}`).set("Cookie", cookies.anna).expect(400);
    }
  });
});

describe("the weekly report by e-mail (D12)", () => {
  const wants = (who: Who) =>
    t.prisma.user.update({ where: { id: ids[who] }, data: { weekMail: true } });

  it("goes out once a week, on Friday from 15:00 on, to those who want it", async () => {
    await task("Router <b>", { doneAt: at(22, "10:00"), assignee: "max" });
    await wants("anna");
    expect(await mails.run(at(25, "13:59"))).toBe(0);
    expect(await mails.run(FRIDAY)).toBe(1);
    expect(await mails.run(at(26, "09:00"))).toBe(0);
    expect(mailer.sent).toHaveLength(1);
    const [mail] = mailer.sent;
    expect(mail?.to).toBe("anna@example.com");
    expect(mail?.subject).toBe("Hakerl: Wochenbericht 21.12. bis 27.12.2026");
    expect(mail?.text).toContain("Erledigt (1)\nKunden-Onboarding\n- Router <b> (22.12. · Max)");
    expect(mail?.text).toContain("Überfällig (0)\n- Nichts");
    expect(mail?.text).toContain(`${APP}/reports/week?woche=2026-12-21`);
    expect(mail?.html).toContain("Router &lt;b&gt;");
    expect(mail?.html).not.toContain("Router <b>");
    // The next week has its own report.
    await task("Neu", { doneAt: at(29, "10:00") });
    expect(await mails.run(new Date("2027-01-01T14:00:00.000Z"))).toBe(1);
  });

  it("names 25 tasks a part and says how many more there are", async () => {
    for (let n = 1; n <= 27; n++) {
      await task(`Nr ${String(n).padStart(2, "0")}`, { dueDate: "2026-12-20" });
    }
    await wants("anna");
    expect(await mails.run(FRIDAY)).toBe(1);
    const text = mailer.sent[0]?.text ?? "";
    expect(text).toContain("Überfällig (27)");
    expect(text.match(/- Nr /g)).toHaveLength(25);
    expect(text).toContain("und 2 weitere");
  });

  it("sends nothing without a task, to a blocked account or about hidden tasks", async () => {
    await task("Geheim", { doneAt: at(22, "10:00") });
    await wants("fremd");
    await wants("max");
    await t.prisma.user.update({ where: { id: ids.max }, data: { disabledAt: at(20, "10:00") } });
    expect(await mails.run(FRIDAY)).toBe(0);
    expect(mailer.sent).toHaveLength(0);
  });

  it("tries again the next hour after a failure, but not without a mail server", async () => {
    await task("Router", { doneAt: at(22, "10:00") });
    await wants("anna");
    mailer.failure = new Error("connection refused");
    expect(await mails.run(FRIDAY)).toBe(0);
    mailer.failure = null;
    expect(await mails.run(at(25, "15:00"))).toBe(1);
    await t.prisma.user.update({ where: { id: ids.anna }, data: { weekMailSentOn: null } });
    mailer.failure = new ChannelNotSetUpError("mail");
    expect(await mails.run(FRIDAY)).toBe(0);
    mailer.failure = null;
    expect(await mails.run(at(25, "15:00"))).toBe(0);
  });

  it("is switched on and off by everybody for themselves", async () => {
    const url = "/api/notifications/settings";
    const before = await get(t.app, url).set("Cookie", cookies.anna).expect(200);
    expect(before.body).toMatchObject({ weekMail: false });
    const on = await put(t.app, url)
      .set("Cookie", cookies.anna)
      .send({ weekMail: true })
      .expect(200);
    expect(on.body).toMatchObject({ weekMail: true });
    const others = await t.prisma.user.findMany({ where: { weekMail: true } });
    expect(others.map((user) => user.id)).toEqual([ids.anna]);
    await put(t.app, url).set("Cookie", cookies.anna).send({ weekMail: "ja" }).expect(400);
  });

  it("has its job in the queue", () => {
    expect(t.app.get(QueueService).jobNames).toContain(WEEK_MAIL_JOB);
  });
});

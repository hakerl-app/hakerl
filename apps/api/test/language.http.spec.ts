import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { Mailer, type MailMessage } from "../src/channels/senders.js";
import { createTestApp, get, patch, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The language of an account (J8): chosen by the user, kept in the account, and used for all
// that the server writes itself.

class FakeMailer extends Mailer {
  readonly sent: MailMessage[] = [];
  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
}

const mailer = new FakeMailer();
let t: TestApp;
let admin: string;
let anna: string;
let max: string;
let annaId: string;

beforeAll(async () => {
  t = await createTestApp((builder) => builder.overrideProvider(Mailer).useValue(mailer));
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailer.sent.length = 0;
  await t.createUser({ email: "admin@example.com", name: "Ada Admin", role: "ADMIN" });
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  await t.createUser({ email: "max@example.com", name: "Max Mitglied" });
  admin = await t.login("admin@example.com");
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
});
afterAll(async () => {
  await t.close();
});

const speak = (cookie: string, language: string) =>
  patch(t.app, "/api/profile").set("Cookie", cookie).send({ language });
const me = async (cookie: string) =>
  (await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(200)).body;
const inbox = async (cookie: string) =>
  (await get(t.app, "/api/inbox").set("Cookie", cookie).expect(200)).body;
const withMailServer = () =>
  t.prisma.systemSetting.create({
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

describe("the language of an account (J8)", () => {
  it("is German until the user changes it, and then theirs alone", async () => {
    expect((await me(anna)).language).toBe("de");
    const saved = await speak(anna, "en").expect(200);
    expect(saved.body.language).toBe("en");
    expect((await me(anna)).language).toBe("en");
    expect((await me(max)).language).toBe("de");
  });

  it("knows two languages and needs a sign-in", async () => {
    await speak(anna, "fr").expect(400);
    await patch(t.app, "/api/profile").send({ language: "en" }).expect(401);
    expect((await me(anna)).language).toBe("de");
  });

  it("names the own list in the language, and leaves the lists of others alone", async () => {
    const before = await inbox(anna);
    await inbox(max);
    expect(before.name).toBe("Meine Aufgaben");
    await speak(anna, "en").expect(200);
    expect(await inbox(anna)).toMatchObject({ id: before.id, name: "My tasks" });
    expect((await inbox(max)).name).toBe("Meine Aufgaben");
    await speak(anna, "de").expect(200);
    expect((await inbox(anna)).name).toBe("Meine Aufgaben");
  });

  it("gives a new project English columns", async () => {
    await speak(anna, "en").expect(200);
    const { body: project } = await post(t.app, "/api/projects")
      .set("Cookie", anna)
      .send({ name: "Website", visibility: "PRIVATE" })
      .expect(201);
    const columns = await t.prisma.column.findMany({
      where: { projectId: project.id },
      orderBy: { position: "asc" },
    });
    expect(columns.map((column) => [column.name, column.isDone])).toEqual([
      ["To do", false],
      ["In progress", false],
      ["Done", true],
    ]);
  });

  it("starts a new account in the chosen language, else in that of the admin", async () => {
    await withMailServer();
    const create = (body: object) =>
      post(t.app, "/api/users")
        .set("Cookie", admin)
        .send({ name: "Nina Neu", ...body })
        .expect(201);
    await create({ email: "one@example.com", language: "en" });
    await create({ email: "two@example.com" });
    await speak(admin, "en").expect(200);
    await create({ email: "three@example.com" });
    const users = await t.prisma.user.findMany({
      where: { name: "Nina Neu" },
      orderBy: { createdAt: "asc" },
      select: { language: true },
    });
    expect(users.map((user) => user.language)).toEqual(["en", "de", "en"]);
    expect(mailer.sent.map((mail) => mail.subject)).toEqual([
      "Your access to Hakerl",
      "Dein Zugang zu Hakerl",
      "Your access to Hakerl",
    ]);
    expect(mailer.sent[0]?.text).toContain("Hello Nina Neu,");
    expect(mailer.sent[0]?.text).toContain("Temporary password: ");
    expect(mailer.sent[0]?.text).not.toMatch(/Passwort|Anmelden/);
  });

  it("writes the mail after a reset in the language of the user, not of the admin", async () => {
    await withMailServer();
    await speak(anna, "en").expect(200);
    await post(t.app, `/api/users/${annaId}/reset-password`).set("Cookie", admin).expect(200);
    expect(mailer.sent[0]?.subject).toBe("Your new temporary password for Hakerl");
  });

  it("writes the test mail in the language of the admin", async () => {
    await withMailServer();
    await speak(admin, "en").expect(200);
    await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(200);
    expect(mailer.sent[0]).toMatchObject({
      subject: "Hakerl: test e-mail",
      text: expect.stringMatching(/^This e-mail comes from Hakerl.*is set up correctly\.$/),
    });
  });

  it("exports with English columns and words", async () => {
    await speak(anna, "en").expect(200);
    const { id } = await inbox(anna);
    await post(t.app, `/api/projects/${id}/tasks`)
      .set("Cookie", anna)
      .send({ title: "Swap the router", priority: "HIGH" })
      .expect(201);
    const { text } = await get(t.app, "/api/export?format=csv").set("Cookie", anna).expect(200);
    const [header, row] = text.split("\r\n");
    expect(header).toContain("Project");
    expect(header).toContain("Hard deadline");
    expect(row).toContain("My tasks");
    expect(row).toContain("high");
    expect(text).not.toMatch(/Meine Aufgaben|hoch|nein/);
  });

  it("reads a share of the phone in the language of the user (H3, B4)", async () => {
    await speak(anna, "en").expect(200);
    const { body: task } = await post(t.app, "/api/inbox/tasks")
      .set("Cookie", anna)
      .send({ text: "tomorrow 9am dentist", parse: true })
      .expect(201);
    expect(task.title).toBe("dentist");
  });
});

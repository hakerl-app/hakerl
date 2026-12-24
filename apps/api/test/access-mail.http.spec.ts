import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "@nestjs/common";

import { Mailer, type MailMessage, SendFailure } from "../src/channels/senders.js";
import { createTestApp, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The temporary password by e-mail (I1): to a new user, and after a reset by an admin, where a
// mail server is set up. A fake takes the place of the mail server and records every mail.

class FakeMailer extends Mailer {
  readonly sent: MailMessage[] = [];
  refuses = false;
  send(message: MailMessage): Promise<void> {
    if (this.refuses) return Promise.reject(new SendFailure("SMTP 550"));
    this.sent.push(message);
    return Promise.resolve();
  }
}

const APP = "https://hakerl.example.at";
const mailer = new FakeMailer();
let t: TestApp;
let admin: string;
let member: string;
let memberId: string;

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
const create = (cookie: string, body: object = {}) =>
  post(t.app, "/api/users")
    .set("Cookie", cookie)
    .send({ email: "neu@example.com", name: "Nina <b>Neu</b>", ...body });

beforeAll(async () => {
  t = await createTestApp((builder) => builder.overrideProvider(Mailer).useValue(mailer));
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailer.sent.length = 0;
  mailer.refuses = false;
  await t.createUser({ email: "admin@example.com", name: "Ada Admin", role: "ADMIN" });
  memberId = (await t.createUser({ email: "max@example.com", name: "Max Mitglied" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("max@example.com");
});
afterAll(async () => {
  await t.close();
});

describe("the temporary password by e-mail (I1)", () => {
  it("invites a new user with address, password and link", async () => {
    await withMailServer();
    await t.prisma.systemSetting.create({ data: { key: "app", value: { publicUrl: APP } } });
    const { body } = await create(admin).expect(201);
    expect(body.mail).toBe("sent");
    expect(mailer.sent).toHaveLength(1);
    const [mail] = mailer.sent;
    expect(mail?.to).toBe("neu@example.com");
    expect(mail?.subject).toBe("Dein Zugang zu Hakerl");
    // Not in the subject: that stands in the list of mails and on locked displays.
    expect(mail?.subject).not.toContain(body.temporaryPassword);
    for (const part of [mail?.text, mail?.html]) {
      expect(part).toContain(body.temporaryPassword);
      expect(part).toContain(`${APP}/login`);
      expect(part).toContain("neu@example.com");
      expect(part).toContain("Ada Admin");
    }
    // A name is text, never markup.
    expect(mail?.html).toContain("Nina &lt;b&gt;Neu&lt;/b&gt;");
    // The password of the mail opens the account, and has to be replaced.
    await t.login("neu@example.com", body.temporaryPassword);
    expect(body.user.mustChangePassword).toBe(true);
  });

  it("sends the new one after a reset, and says where to ask without an address of the app", async () => {
    await withMailServer();
    const { body } = await post(t.app, `/api/users/${memberId}/reset-password`)
      .set("Cookie", admin)
      .expect(200);
    expect(body.mail).toBe("sent");
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe("max@example.com");
    expect(mailer.sent[0]?.subject).toBe("Dein neues vorläufiges Passwort für Hakerl");
    expect(mailer.sent[0]?.text).toContain(body.temporaryPassword);
    expect(mailer.sent[0]?.text).toContain("Die Adresse von Hakerl bekommst du von Ada Admin.");
    expect(mailer.sent[0]?.html).not.toContain("<a ");
  });

  it("sends nothing without a mail server, and the account is there all the same", async () => {
    const { body } = await create(admin).expect(201);
    expect(body.mail).toBe("off");
    expect(mailer.sent).toEqual([]);
    await t.login("neu@example.com", body.temporaryPassword);
  });

  it("says when the mail did not go out, keeps the account, and logs no password", async () => {
    await withMailServer();
    mailer.refuses = true;
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const { body } = await create(admin).expect(201);
    expect(body.mail).toBe("failed");
    const said = JSON.stringify(warn.mock.calls);
    warn.mockRestore();
    expect(said).toContain("SMTP 550");
    expect(said).not.toContain(body.temporaryPassword);
    expect(said).not.toContain("neu@example.com");
    await t.login("neu@example.com", body.temporaryPassword);
  });

  it("is for admins only: a member and a visitor cause no mail", async () => {
    await withMailServer();
    await create(member).expect(403);
    await post(t.app, `/api/users/${memberId}/reset-password`).set("Cookie", member).expect(403);
    await post(t.app, "/api/users").send({ email: "x@example.com", name: "X" }).expect(401);
    expect(mailer.sent).toEqual([]);
  });

  it("sends nothing for an address that is taken", async () => {
    await withMailServer();
    await create(admin, { email: "max@example.com" }).expect(409);
    expect(mailer.sent).toEqual([]);
  });
});

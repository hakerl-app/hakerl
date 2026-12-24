import type { SystemInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  ChannelNotSetUpError,
  Mailer,
  type MailMessage,
  SendFailure,
} from "../src/channels/senders.js";
import { MAIL_TESTS_PER_MINUTE } from "../src/system/mail-test.service.js";
import { APP_VERSION } from "../src/system/version.js";
import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Einstellungen → System (D4): the address of the app and the mail server, for admins only.
// The password of the mail server never comes back. A fake takes the place of the mail server.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

class FakeMailer extends Mailer {
  readonly sent: MailMessage[] = [];
  failure: Error | null = null;
  send(message: MailMessage): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    this.sent.push(message);
    return Promise.resolve();
  }
}

let t: TestApp;
const mailer = new FakeMailer();
let admin: string;
let member: string;

const MAIL = {
  host: "mail.example.at",
  port: 587,
  security: "STARTTLS",
  user: "hakerl@example.at",
  password: "ein-geheimes-passwort-1234",
  fromName: "Hakerl",
  fromAddress: "hakerl@example.at",
};

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(Mailer).useValue(mailer));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailer.sent.length = 0;
  mailer.failure = null;
  await t.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" });
  await t.createUser({ email: "max@example.com", name: "Max Steiner" });
  admin = await t.login("anna@example.com");
  member = await t.login("max@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const info = async () =>
  (await get(t.app, "/api/system").set("Cookie", admin).expect(200)).body as SystemInfo;

describe("Einstellungen → System (D4)", () => {
  it("starts empty and names the version", async () => {
    expect(await info()).toEqual({
      version: APP_VERSION,
      publicUrl: null,
      mail: null,
      push: { enabled: false, publicKey: null, subject: null, devices: 0 },
      secretConfigured: true,
    });
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("keeps the address of the app as its origin", async () => {
    await put(t.app, "/api/system/app")
      .set("Cookie", admin)
      .send({ publicUrl: "https://Hakerl.Example.at/" })
      .expect(200);
    expect((await info()).publicUrl).toBe("https://hakerl.example.at");
    for (const publicUrl of [
      "ftp://hakerl.example.at",
      "https://hakerl.example.at/pfad",
      "https://hakerl.example.at/?a=1",
      "https://user:pw@hakerl.example.at",
      "hakerl.example.at",
      "",
    ]) {
      await put(t.app, "/api/system/app").set("Cookie", admin).send({ publicUrl }).expect(400);
    }
    expect((await info()).publicUrl).toBe("https://hakerl.example.at");
  });

  it("stores the mail server; the password never comes back, only its last four characters", async () => {
    const saved = (await put(t.app, "/api/system/mail").set("Cookie", admin).send(MAIL).expect(200))
      .body as SystemInfo;
    expect(saved.mail).toEqual({
      host: "mail.example.at",
      port: 587,
      security: "STARTTLS",
      user: "hakerl@example.at",
      hasPassword: true,
      passwordHint: "1234",
      fromName: "Hakerl",
      fromAddress: "hakerl@example.at",
    });
    expect(JSON.stringify(saved)).not.toContain(MAIL.password);
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "mail" } });
    expect(JSON.stringify(row.value)).not.toContain(MAIL.password);

    // Left out, the password stays for the same server: here a new sender.
    const { password: _left, ...withoutPassword } = MAIL;
    await put(t.app, "/api/system/mail")
      .set("Cookie", admin)
      .send({ ...withoutPassword, fromName: "Hakerl Büro" })
      .expect(200);
    expect((await info()).mail).toMatchObject({ fromName: "Hakerl Büro", hasPassword: true });
    // With another server, port, encryption or user it has to be given again: the stored
    // one never goes to a server it was not given for.
    for (const change of [
      { host: "mail.fremd.example" },
      { port: 465, security: "TLS" },
      { security: "TLS" },
      { user: "jemand@example.at" },
    ]) {
      const refused = await put(t.app, "/api/system/mail")
        .set("Cookie", admin)
        .send({ ...withoutPassword, ...change })
        .expect(400);
      expect(refused.body).toMatchObject({ code: "MAIL_PASSWORD_REQUIRED" });
    }
    expect((await info()).mail).toMatchObject({ host: "mail.example.at", port: 587 });
    await put(t.app, "/api/system/mail")
      .set("Cookie", admin)
      .send({ ...MAIL, port: 465, security: "TLS" })
      .expect(200);
    expect((await info()).mail).toMatchObject({ port: 465, security: "TLS", hasPassword: true });
    // A short password shows nothing of itself.
    await put(t.app, "/api/system/mail")
      .set("Cookie", admin)
      .send({ ...MAIL, password: "kurz-1234" })
      .expect(200);
    expect((await info()).mail).toMatchObject({ hasPassword: true, passwordHint: null });
    // Without a user there is no password.
    await put(t.app, "/api/system/mail")
      .set("Cookie", admin)
      .send({ ...withoutPassword, user: null })
      .expect(200);
    expect((await info()).mail).toMatchObject({
      user: null,
      hasPassword: false,
      passwordHint: null,
    });

    await del(t.app, "/api/system/mail").set("Cookie", admin).expect(200);
    expect((await info()).mail).toBeNull();
  });

  it("refuses a host, port, sender or field that is not right", async () => {
    for (const body of [
      { ...MAIL, host: "mail example" },
      { ...MAIL, host: "-mail.example.at" },
      { ...MAIL, host: "mail.example.at/pfad" },
      { ...MAIL, port: 0 },
      { ...MAIL, port: 70_000 },
      { ...MAIL, port: "587" },
      { ...MAIL, security: "SSL" },
      { ...MAIL, fromAddress: "keine-adresse" },
      { ...MAIL, fromName: "" },
      { ...MAIL, extra: true },
    ]) {
      await put(t.app, "/api/system/mail").set("Cookie", admin).send(body).expect(400);
    }
    expect((await info()).mail).toBeNull();
  });

  it("is for admins only, needs a session and the CSRF header", async () => {
    await get(t.app, "/api/system").set("Cookie", member).expect(403);
    await put(t.app, "/api/system/app")
      .set("Cookie", member)
      .send({ publicUrl: "https://boese.example" })
      .expect(403);
    await put(t.app, "/api/system/mail").set("Cookie", member).send(MAIL).expect(403);
    await del(t.app, "/api/system/mail").set("Cookie", member).expect(403);
    await post(t.app, "/api/system/mail/test").set("Cookie", member).expect(403);
    await get(t.app, "/api/system").expect(401);
    await put(t.app, "/api/system/mail").send(MAIL).expect(401);
    await post(t.app, "/api/system/mail/test").expect(401);
    const { default: request } = await import("supertest");
    await request(t.app.getHttpServer())
      .put("/api/system/app")
      .set("Cookie", admin)
      .send({ publicUrl: "https://hakerl.example.at" })
      .expect(403);
    expect((await info()).publicUrl).toBeNull();
    expect(mailer.sent).toEqual([]);
  });
});

describe("the test mail (D4)", () => {
  it("goes to the admin's own address, with the address of the app", async () => {
    await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(409);
    await put(t.app, "/api/system/mail").set("Cookie", admin).send(MAIL).expect(200);
    await put(t.app, "/api/system/app")
      .set("Cookie", admin)
      .send({ publicUrl: "https://hakerl.example.at" })
      .expect(200);
    const response = await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(200);
    expect(response.body).toEqual({ to: "anna@example.com" });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe("anna@example.com");
    expect(mailer.sent[0]?.text).toContain("https://hakerl.example.at");
  });

  it("says why it did not go out, and that the server is not set up", async () => {
    await put(t.app, "/api/system/mail").set("Cookie", admin).send(MAIL).expect(200);
    mailer.failure = new SendFailure("SMTP 535");
    const failed = await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(502);
    expect(failed.body).toMatchObject({ code: "MAIL_TEST_FAILED", reason: "SMTP 535" });
    mailer.failure = new ChannelNotSetUpError("EMAIL");
    const missing = await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(409);
    expect(missing.body).toMatchObject({ code: "MAIL_NOT_SET_UP" });
  });

  it("takes at most five a minute from one admin", async () => {
    await put(t.app, "/api/system/mail").set("Cookie", admin).send(MAIL).expect(200);
    for (let index = 0; index < MAIL_TESTS_PER_MINUTE; index++) {
      await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(200);
    }
    const refused = await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(429);
    expect(refused.body).toMatchObject({ code: "MAIL_TEST_RATE_LIMITED" });
    expect(mailer.sent).toHaveLength(MAIL_TESTS_PER_MINUTE);
  });

  it("says so when the stored password cannot be read any more", async () => {
    await put(t.app, "/api/system/mail").set("Cookie", admin).send(MAIL).expect(200);
    // As after a changed APP_SECRET: the stored value was sealed with another key.
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "mail" } });
    await t.prisma.systemSetting.update({
      where: { key: "mail" },
      data: {
        value: {
          ...(row.value as object),
          passwordSealed: "v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA",
        },
      },
    });
    const refused = await post(t.app, "/api/system/mail/test").set("Cookie", admin).expect(409);
    expect(refused.body).toMatchObject({ code: "MAIL_PASSWORD_UNREADABLE" });
    expect(mailer.sent).toEqual([]);
  });
});

describe("without APP_SECRET", () => {
  it("stores no password, but a server without one", async () => {
    delete process.env["APP_SECRET"];
    const bare = await createTestApp((builder) =>
      builder.overrideProvider(Mailer).useValue(mailer),
    );
    try {
      await resetDatabase(bare.prisma);
      await bare.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" });
      const cookie = await bare.login("anna@example.com");
      const refused = await put(bare.app, "/api/system/mail")
        .set("Cookie", cookie)
        .send(MAIL)
        .expect(409);
      expect(refused.body).toMatchObject({ code: "MAIL_SECRET_MISSING" });
      await put(bare.app, "/api/system/mail")
        .set("Cookie", cookie)
        .send({ ...MAIL, user: null, password: undefined })
        .expect(200);
      const shown = (await get(bare.app, "/api/system").set("Cookie", cookie).expect(200))
        .body as SystemInfo;
      expect(shown.secretConfigured).toBe(false);
      expect(shown.mail).toMatchObject({ user: null, hasPassword: false });
    } finally {
      await bare.close();
      process.env["APP_SECRET"] = APP_SECRET;
    }
  });
});

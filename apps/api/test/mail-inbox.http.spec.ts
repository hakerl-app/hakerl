import "reflect-metadata";

import type { MailInboxInfo, UpdateMailInboxRequest } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../src/common/api-error.js";
import { ENV } from "../src/config/config.module.js";
import type { Env } from "../src/config/env.js";
import {
  MAILS_PER_RUN,
  MailInboxFetchService,
} from "../src/mail-inbox/mail-inbox-fetch.service.js";
import { MailInboxSettingsService } from "../src/mail-inbox/mail-inbox-settings.service.js";
import { MailIntakeService } from "../src/mail-inbox/mail-intake.service.js";
import { Mailbox, MemoryMailbox } from "../src/mail-inbox/mailbox.js";
import { StubWebhookSender, WebhookSender } from "../src/webhooks/webhook-sender.js";
import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Tasks by e-mail (F6, spec 4.21), the mailbox: the settings for admins with the
// password sealed, the test of the connection, and the fetching once a minute with its status.
// A mailbox in memory stands in for the IMAP server.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "k3y8x2m4q7ab";
const PASSWORD = "postfach-passwort";
const MAILBOX: UpdateMailInboxRequest = {
  enabled: true,
  address: "aufgaben@firma.at",
  host: "imap.firma.at",
  port: 993,
  security: "TLS",
  user: "aufgaben@firma.at",
  password: PASSWORD,
  folder: "INBOX",
  requireKey: true,
};
const NOW = new Date("2026-12-18T09:00:00Z");

const mailbox = new MemoryMailbox();
let t: TestApp;
let fetcher: MailInboxFetchService;
let admin: string;
let member: string;
let adminId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) =>
    builder
      .overrideProvider(WebhookSender)
      .useValue(new StubWebhookSender())
      .overrideProvider(Mailbox)
      .useValue(mailbox),
  );
  fetcher = t.app.get(MailInboxFetchService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  mailbox.mails.length = 0;
  mailbox.seen.length = 0;
  mailbox.fail = null;
  adminId = (await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" })).id;
  const anna = await t.createUser({ email: "anna@example.com", name: "Anna Kern" });
  await t.prisma.user.update({ where: { id: anna.id }, data: { mailKey: KEY } });
  admin = await t.login("chef@example.com");
  member = await t.login("anna@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const info = async () =>
  (await get(t.app, "/api/system/mail-inbox").set("Cookie", admin).expect(200))
    .body as MailInboxInfo;
const save = (body: object, cookie = admin) =>
  put(t.app, "/api/system/mail-inbox").set("Cookie", cookie).send(body);

function mail(from = "anna@example.com", to = `aufgaben+${KEY}@firma.at`): Buffer {
  return Buffer.from(
    [`From: ${from}`, `To: ${to}`, "Subject: Rückruf", "", "Bitte zurückrufen."].join("\r\n"),
  );
}

describe("the settings of the mailbox (F6)", () => {
  it("starts empty", async () => {
    expect(await info()).toEqual({
      settings: null,
      status: {
        lastRunAt: null,
        lastError: null,
        lastErrorAt: null,
        day: null,
        created: 0,
        dropped: {},
      },
    });
  });

  it("stores the mailbox with the password sealed", async () => {
    const saved = (await save(MAILBOX).expect(200)).body as MailInboxInfo;
    expect(saved.settings).toEqual({
      enabled: true,
      address: "aufgaben@firma.at",
      host: "imap.firma.at",
      port: 993,
      security: "TLS",
      user: "aufgaben@firma.at",
      hasPassword: true,
      passwordHint: "wort",
      folder: "INBOX",
      requireKey: true,
    });
    expect(JSON.stringify(await info())).not.toContain(PASSWORD);
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "mail-inbox" } });
    expect(JSON.stringify(row.value)).not.toContain(PASSWORD);
    // Short passwords show no hint.
    const short = (await save({ ...MAILBOX, password: "kurz" }).expect(200)).body as MailInboxInfo;
    expect(short.settings?.passwordHint).toBeNull();
  });

  it("keeps the password for the same server and asks for it for another one", async () => {
    const first = await save({ ...MAILBOX, password: undefined }).expect(400);
    expect(first.body).toMatchObject({ code: "MAIL_INBOX_PASSWORD_REQUIRED" });
    await save(MAILBOX).expect(200);
    const { password: _password, ...withoutPassword } = MAILBOX;
    const kept = (
      await save({ ...withoutPassword, folder: "Aufgaben", requireKey: false }).expect(200)
    ).body as MailInboxInfo;
    expect(kept.settings).toMatchObject({
      hasPassword: true,
      folder: "Aufgaben",
      requireKey: false,
    });
    for (const change of [
      { host: "imap.andere.at" },
      { port: 143 },
      { security: "STARTTLS" },
      { user: "jemand@firma.at" },
    ]) {
      const response = await save({ ...withoutPassword, ...change }).expect(400);
      expect(response.body).toMatchObject({ code: "MAIL_INBOX_PASSWORD_REQUIRED" });
    }
    // The old password still goes to the old server.
    await post(t.app, "/api/system/mail-inbox/test").set("Cookie", admin).expect(200);
    expect(mailbox.seen.at(-1)).toMatchObject({ host: "imap.firma.at", password: PASSWORD });
  });

  it("checks what it is given", async () => {
    for (const body of [
      { ...MAILBOX, port: 0 },
      { ...MAILBOX, port: 70_000 },
      { ...MAILBOX, address: "keine-adresse" },
      { ...MAILBOX, host: "http://imap.firma.at" },
      { ...MAILBOX, security: "SSL" },
      { ...MAILBOX, user: " " },
      { ...MAILBOX, folder: "Alle*" },
      { ...MAILBOX, folder: "Zeile\nzwei" },
      { ...MAILBOX, extra: true },
    ]) {
      const response = await save(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    // The folder has a default.
    const { folder: _folder, ...withoutFolder } = MAILBOX;
    const saved = (await save(withoutFolder).expect(200)).body as MailInboxInfo;
    expect(saved.settings?.folder).toBe("INBOX");
  });

  it("removes the mailbox and its status", async () => {
    await save(MAILBOX).expect(200);
    mailbox.put(mail());
    await fetcher.run(NOW);
    expect((await info()).status.created).toBe(1);
    const removed = (await del(t.app, "/api/system/mail-inbox").set("Cookie", admin).expect(200))
      .body as MailInboxInfo;
    expect(removed).toMatchObject({ settings: null, status: { created: 0, lastRunAt: null } });
  });

  it("writes each change to the audit log, without the password", async () => {
    await save(MAILBOX).expect(200);
    await del(t.app, "/api/system/mail-inbox").set("Cookie", admin).expect(200);
    const entries = await t.prisma.auditEvent.findMany({
      where: { kind: "SYSTEM_SETTINGS" },
      orderBy: { createdAt: "asc" },
    });
    expect(entries.map((entry) => entry.details)).toEqual([
      { area: "mail-inbox", enabled: true, password: true },
      { area: "mail-inbox", removed: true },
    ]);
    expect(entries.every((entry) => entry.actorId === adminId)).toBe(true);
    expect(JSON.stringify(entries)).not.toContain(PASSWORD);
  });

  it("cannot store a password without APP_SECRET", async () => {
    const env = t.app.get<Env>(ENV);
    const withoutSecret = new MailInboxSettingsService(t.prisma, { ...env, APP_SECRET: undefined });
    const error = await withoutSecret.set(MAILBOX).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(409);
    expect((error as ApiError).getResponse()).toMatchObject({ code: "MAIL_INBOX_SECRET_MISSING" });
  });

  it("is for admins with a session only", async () => {
    await get(t.app, "/api/system/mail-inbox").expect(401);
    await put(t.app, "/api/system/mail-inbox").send(MAILBOX).expect(401);
    await post(t.app, "/api/system/mail-inbox/test").expect(401);
    await get(t.app, "/api/system/mail-inbox").set("Cookie", member).expect(403);
    await save(MAILBOX, member).expect(403);
    await del(t.app, "/api/system/mail-inbox").set("Cookie", member).expect(403);
    await post(t.app, "/api/system/mail-inbox/test").set("Cookie", member).expect(403);
    const { token } = (
      await post(t.app, "/api/auth/tokens")
        .set("Cookie", admin)
        .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort" })
        .expect(201)
    ).body as { token: string };
    const response = await get(t.app, "/api/system/mail-inbox")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
    expect(response.body).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    expect(await t.prisma.systemSetting.count({ where: { key: "mail-inbox" } })).toBe(0);
  });
});

describe("the test of the connection (F6)", () => {
  const test = () => post(t.app, "/api/system/mail-inbox/test").set("Cookie", admin);

  it("needs a mailbox", async () => {
    const response = await test().expect(409);
    expect(response.body).toMatchObject({ code: "MAIL_INBOX_NOT_SET_UP" });
  });

  it("signs in and counts the mails without touching them, also while switched off", async () => {
    await save({ ...MAILBOX, enabled: false }).expect(200);
    mailbox.put(mail(), mail());
    expect((await test().expect(200)).body).toEqual({ messages: 2 });
    expect(mailbox.mails).toHaveLength(2);
    expect(mailbox.seen.at(-1)).toEqual({
      host: "imap.firma.at",
      port: 993,
      security: "TLS",
      user: "aufgaben@firma.at",
      password: PASSWORD,
      folder: "INBOX",
    });
  });

  it("says why the mailbox could not be reached", async () => {
    await save(MAILBOX).expect(200);
    mailbox.fail = "Authentication failed.";
    const response = await test().expect(502);
    expect(response.body).toMatchObject({
      code: "MAIL_INBOX_TEST_FAILED",
      reason: "Authentication failed.",
    });
  });

  it("allows five tests a minute", async () => {
    await save(MAILBOX).expect(200);
    for (let index = 0; index < 5; index += 1) await test().expect(200);
    const response = await test().expect(429);
    expect(response.body).toMatchObject({ code: "MAIL_INBOX_TEST_RATE_LIMITED" });
  });
});

describe("fetching the mailbox (F6)", () => {
  it("does nothing without a mailbox or while it is switched off", async () => {
    mailbox.put(mail());
    expect(await fetcher.run(NOW)).toBeNull();
    await save({ ...MAILBOX, enabled: false }).expect(200);
    expect(await fetcher.run(NOW)).toBeNull();
    expect(mailbox.mails).toHaveLength(1);
    expect(mailbox.seen).toHaveLength(0);
  });

  it("makes tasks, deletes every mail and counts per reason", async () => {
    await save(MAILBOX).expect(200);
    mailbox.put(
      mail(),
      mail("fremd@example.com"),
      null,
      mail("anna@example.com", "aufgaben@firma.at"),
    );
    expect(await fetcher.run(NOW)).toEqual({
      created: 1,
      dropped: { UNKNOWN_SENDER: 1, TOO_LARGE: 1, KEY: 1 },
    });
    expect(mailbox.mails).toHaveLength(0);
    expect(await t.prisma.task.count()).toBe(1);
    expect((await info()).status).toEqual({
      lastRunAt: NOW.toISOString(),
      lastError: null,
      lastErrorAt: null,
      day: "2026-12-18",
      created: 1,
      dropped: { UNKNOWN_SENDER: 1, TOO_LARGE: 1, KEY: 1 },
    });
    // The next run adds to the day; the next day starts at zero.
    mailbox.put(mail(), mail("fremd@example.com"));
    await fetcher.run(new Date("2026-12-18T20:00:00Z"));
    expect((await info()).status).toMatchObject({
      created: 2,
      dropped: { UNKNOWN_SENDER: 2, TOO_LARGE: 1, KEY: 1 },
    });
    mailbox.put(mail());
    await fetcher.run(new Date("2026-12-19T08:00:00Z"));
    expect((await info()).status).toMatchObject({ day: "2026-12-19", created: 1, dropped: {} });
  });

  it("reads at most 50 mails a minute", async () => {
    await save(MAILBOX).expect(200);
    for (let index = 0; index < MAILS_PER_RUN + 5; index += 1)
      mailbox.put(mail("fremd@example.com"));
    expect(await fetcher.run(NOW)).toEqual({ created: 0, dropped: { UNKNOWN_SENDER: 50 } });
    expect(mailbox.mails).toHaveLength(5);
    await fetcher.run(NOW);
    expect(mailbox.mails).toHaveLength(0);
  });

  it("never fetches twice at the same time", async () => {
    await save(MAILBOX).expect(200);
    mailbox.put(mail("fremd@example.com"));
    const runs = await Promise.all([fetcher.run(NOW), fetcher.run(NOW)]);
    expect(runs).toEqual([{ created: 0, dropped: { UNKNOWN_SENDER: 1 } }, null]);
  });

  it("notes a mailbox that cannot be reached and leaves the mails", async () => {
    await save(MAILBOX).expect(200);
    mailbox.put(mail());
    mailbox.fail = "connect ECONNREFUSED 10.0.0.5:993";
    expect(await fetcher.run(NOW)).toEqual({ created: 0, dropped: {} });
    expect(mailbox.mails).toHaveLength(1);
    expect((await info()).status).toMatchObject({
      lastRunAt: null,
      lastError: "connect ECONNREFUSED 10.0.0.5:993",
      lastErrorAt: NOW.toISOString(),
    });
    // The next good run clears the error.
    mailbox.fail = null;
    const later = new Date("2026-12-18T09:01:00Z");
    await fetcher.run(later);
    expect((await info()).status).toMatchObject({
      lastRunAt: later.toISOString(),
      lastError: null,
      created: 1,
    });
  });

  it("keeps a mail whose handling broke off, and what came before counts", async () => {
    await save(MAILBOX).expect(200);
    mailbox.put(mail(), mail(), mail());
    const intake = t.app.get(MailIntakeService);
    const original = intake.accept.bind(intake);
    const accept = vi
      .spyOn(intake, "accept")
      .mockImplementationOnce(original)
      .mockRejectedValueOnce(new Error("database gone"));
    expect(await fetcher.run(NOW)).toEqual({ created: 1, dropped: {} });
    accept.mockRestore();
    expect(mailbox.mails).toHaveLength(2);
    expect((await info()).status).toMatchObject({ created: 1, lastError: "database gone" });
  });

  it("never fetches with a password that cannot be read any more", async () => {
    await save(MAILBOX).expect(200);
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "mail-inbox" } });
    await t.prisma.systemSetting.update({
      where: { key: "mail-inbox" },
      data: { value: { ...(row.value as object), passwordSealed: "v1.kaputt" } },
    });
    mailbox.put(mail());
    expect(await fetcher.run(NOW)).toBeNull();
    expect(mailbox.mails).toHaveLength(1);
  });
});

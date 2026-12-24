import "reflect-metadata";

import { readFileSync } from "node:fs";

import {
  MAIL_MAX_BYTES,
  MAIL_TASKS_PER_HOUR,
  type MailAddress,
  type TaskDetails,
  type UpdateMailInboxRequest,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveEventsService } from "../src/live/live-events.service.js";
import { MailInboxSettingsService } from "../src/mail-inbox/mail-inbox-settings.service.js";
import { type MailOutcome, MailIntakeService } from "../src/mail-inbox/mail-intake.service.js";
import { StubWebhookSender, WebhookSender } from "../src/webhooks/webhook-sender.js";
import { createTestApp, get, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Tasks by e-mail (F6, spec 4.21), the intake: a mail from a known sender to the
// personal address becomes a task in the sender's inbox, with its files; everything else is
// dropped with a reason. And the personal address in GET /api/me/mail-address.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "k3y8x2m4q7ab";
const MAILBOX: UpdateMailInboxRequest = {
  enabled: true,
  address: "aufgaben@firma.at",
  host: "imap.firma.at",
  port: 993,
  security: "TLS",
  user: "aufgaben@firma.at",
  password: "postfach-passwort",
  folder: "INBOX",
  requireKey: true,
};
/** Friday, 18 December 2026, 10:00 in Vienna. */
const NOW = new Date("2026-12-18T09:00:00Z");

let t: TestApp;
let intake: MailIntakeService;
let settings: MailInboxSettingsService;
let anna: string;
let max: string;
let annaId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) =>
    builder.overrideProvider(WebhookSender).useValue(new StubWebhookSender()),
  );
  intake = t.app.get(MailIntakeService);
  settings = t.app.get(MailInboxSettingsService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  await t.createUser({ email: "max@example.com", name: "Max Steiner" });
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
  await t.prisma.user.update({ where: { id: annaId }, data: { mailKey: KEY } });
  await settings.set(MAILBOX);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const fixture = (name: string) => readFileSync(new URL(`./fixtures/mail/${name}`, import.meta.url));

/** A plain mail; `to` defaults to Anna's personal address. */
function mail(input: {
  from?: string;
  to?: string;
  subject?: string;
  body?: string;
  headers?: readonly string[];
}): Buffer {
  return Buffer.from(
    [
      `From: ${input.from ?? "anna@example.com"}`,
      `To: ${input.to ?? `aufgaben+${KEY}@firma.at`}`,
      `Subject: ${input.subject ?? "Rückruf Berger"}`,
      ...(input.headers ?? []),
      "Content-Type: text/plain; charset=utf-8",
      "",
      input.body ?? "Bitte zurückrufen.",
    ].join("\r\n"),
  );
}

const accept = (raw: Buffer, now = NOW) =>
  intake.accept(raw, { address: MAILBOX.address, requireKey: MAILBOX.requireKey }, now);

function created(outcome: MailOutcome): { taskId: string; projectId: string } {
  if (!outcome.created) throw new Error(`dropped: ${outcome.reason}`);
  return outcome;
}

const task = async (id: string, cookie = anna) =>
  (await get(t.app, `/api/tasks/${id}`).set("Cookie", cookie).expect(200)).body as TaskDetails;
const taskCount = () => t.prisma.task.count();

describe("a mail becomes a task (F6)", () => {
  it("puts an answer from Outlook into the sender's inbox, with its files", async () => {
    const outcome = await accept(fixture("outlook-attachments.eml"));
    expect(outcome).toMatchObject({ created: true, attachments: 2 });
    const { taskId, projectId } = created(outcome);
    const inbox = await t.prisma.project.findFirstOrThrow({
      where: { ownerId: annaId, kind: "INBOX" },
    });
    expect(projectId).toBe(inbox.id);

    const details = await task(taskId);
    expect(details.title).toBe("Angebot für Familie Berger");
    expect(details.description).toBe(
      "Bitte das Angebot bis Freitag prüfen.\n\n#Vertrieb @max morgen !1\n\nGrüße\nAnna\n\n" +
        "Nicht übernommene Anhänge: setup.exe, falsch.png.",
    );
    // Foreign text is text: no day, no priority, no person, no other project.
    expect(details).toMatchObject({ projectId: inbox.id, dueDate: null, priority: "NONE" });
    expect(details.assignees).toEqual([]);
    // The two files, not the logo of the signature.
    expect(details.attachments.map((file) => file.name).sort()).toEqual([
      "Angebot.pdf",
      "Plan.png",
    ]);
    expect(details.creator?.id).toBe(annaId);

    const history = await get(t.app, `/api/tasks/${taskId}/history`)
      .set("Cookie", anna)
      .expect(200);
    expect(history.body.entries).toContainEqual(
      expect.objectContaining({
        kind: "CREATED",
        actor: expect.objectContaining({ id: annaId }),
        via: { kind: "EMAIL", name: "" },
      }),
    );
    // Nobody else sees it.
    await get(t.app, `/api/tasks/${taskId}`).set("Cookie", max).expect(404);
  });

  it("reads a mail with HTML only and names the day without a subject", async () => {
    // 00:30 on 19 December in Vienna.
    const outcome = await accept(fixture("html-only.eml"), new Date("2026-12-18T23:30:00Z"));
    const details = await task(created(outcome).taskId);
    expect(details.title).toBe("E-Mail vom 19.12.2026");
    expect(details.description).toContain("Herr Berger bittet um Rückruf.");
    expect(details.description).not.toContain("<");
  });

  it("drops automatic mails", async () => {
    for (const name of ["auto-reply.eml", "bounce.eml", "newsletter.eml"]) {
      expect(await accept(fixture(name)), name).toEqual({ created: false, reason: "AUTOMATIC" });
    }
    expect(await taskCount()).toBe(0);
  });

  it("drops unknown senders, several senders and the mailbox itself", async () => {
    expect(await accept(mail({ from: "fremd@example.com" }))).toEqual({
      created: false,
      reason: "UNKNOWN_SENDER",
    });
    expect(await accept(mail({ from: "anna@example.com, max@example.com" }))).toEqual({
      created: false,
      reason: "UNKNOWN_SENDER",
    });
    expect(await accept(mail({ from: "Aufgaben <aufgaben@firma.at>" }))).toEqual({
      created: false,
      reason: "OWN",
    });
    expect(await accept(mail({ from: `aufgaben+${KEY}@firma.at` }))).toEqual({
      created: false,
      reason: "OWN",
    });
    expect(await taskCount()).toBe(0);
  });

  it("finds the sender whatever the case of the address", async () => {
    created(await accept(mail({ from: "Anna Kern <ANNA@Example.COM>" })));
  });

  it("drops mails of a blocked account", async () => {
    await t.prisma.user.update({ where: { id: annaId }, data: { disabledAt: new Date() } });
    expect(await accept(mail({}))).toEqual({ created: false, reason: "BLOCKED" });
    expect(await taskCount()).toBe(0);
  });

  it("needs the personal address with the right key", async () => {
    expect(await accept(mail({ to: "aufgaben@firma.at" }))).toEqual({
      created: false,
      reason: "KEY",
    });
    expect(await accept(mail({ to: "aufgaben+falsch0000000@firma.at" }))).toEqual({
      created: false,
      reason: "KEY",
    });
    // The key of somebody else is no key of Anna's.
    await t.prisma.user.update({
      where: { email: "max@example.com" },
      data: { mailKey: "maxschluessel" },
    });
    expect(await accept(mail({ to: "aufgaben+maxschluessel@firma.at" }))).toEqual({
      created: false,
      reason: "KEY",
    });
    // Found in Cc and in the headers of the delivery as well.
    created(await accept(mail({ to: "chef@firma.at", headers: [`Cc: aufgaben+${KEY}@firma.at`] })));
    created(
      await accept(
        mail({ to: "aufgaben@firma.at", headers: [`Delivered-To: aufgaben+${KEY}@firma.at`] }),
      ),
    );
    created(
      await accept(
        mail({ to: "aufgaben@firma.at", headers: [`X-Original-To: aufgaben+${KEY}@firma.at`] }),
      ),
    );
  });

  it("drops a mail to a personal address before its key was ever made", async () => {
    await t.prisma.user.update({ where: { id: annaId }, data: { mailKey: null } });
    expect(await accept(mail({ to: "aufgaben+@firma.at" }))).toEqual({
      created: false,
      reason: "KEY",
    });
  });

  it("does without the key when the admin says so", async () => {
    await t.prisma.user.update({ where: { id: annaId }, data: { mailKey: null } });
    const outcome = await intake.accept(
      mail({ to: "aufgaben@firma.at" }),
      { address: MAILBOX.address, requireKey: false },
      NOW,
    );
    created(outcome);
  });

  it("takes at most 30 mails of one person within an hour", async () => {
    for (let index = 0; index < MAIL_TASKS_PER_HOUR; index += 1) {
      created(await accept(mail({ subject: `Mail ${String(index)}` })));
    }
    expect(await accept(mail({ subject: "Eine zu viel" }))).toEqual({
      created: false,
      reason: "TOO_MANY",
    });
    // An hour later the next one goes through: the count looks at the time of the tasks.
    await t.prisma.taskEvent.updateMany({
      where: { actorId: annaId },
      data: { createdAt: new Date(NOW.getTime() - 61 * 60 * 1000) },
    });
    created(await accept(mail({ subject: "Später" })));
  });

  it("does not count mails of somebody else", async () => {
    for (let index = 0; index < MAIL_TASKS_PER_HOUR; index += 1) {
      created(await accept(mail({ subject: `Mail ${String(index)}` })));
    }
    await t.prisma.user.update({
      where: { email: "max@example.com" },
      data: { mailKey: "maxschluessel" },
    });
    created(await accept(mail({ from: "max@example.com", to: "aufgaben+maxschluessel@firma.at" })));
  });

  it("drops a mail that is too large or cannot be read", async () => {
    expect(await accept(Buffer.alloc(MAIL_MAX_BYTES + 1, "a"))).toEqual({
      created: false,
      reason: "TOO_LARGE",
    });
    const hugeHeader = Buffer.from(`X-Viel: ${"a".repeat(1_100_000)}\r\n`);
    expect(await accept(Buffer.concat([hugeHeader, mail({})]))).toEqual({
      created: false,
      reason: "UNREADABLE",
    });
    expect(await taskCount()).toBe(0);
  });

  it("tells the open inbox at once", async () => {
    const live = vi.spyOn(t.app.get(LiveEventsService), "project");
    const { taskId, projectId } = created(await accept(mail({ subject: "Sofort sichtbar" })));
    expect(live).toHaveBeenCalledWith(projectId, [taskId]);
    live.mockRestore();
  });
});

describe("the personal address (F6)", () => {
  const address = async (cookie: string) =>
    (await get(t.app, "/api/me/mail-address").set("Cookie", cookie).expect(200))
      .body as MailAddress;

  it("is null while there is no mailbox", async () => {
    await settings.remove();
    expect(await address(anna)).toEqual({ address: null });
    await settings.set({ ...MAILBOX, enabled: false });
    expect(await address(anna)).toEqual({ address: null });
  });

  it("is the address of the mailbox with a key of one's own", async () => {
    expect(await address(anna)).toEqual({ address: `aufgaben+${KEY}@firma.at` });
    // Max gets a key on first sight; it stays the same.
    const first = (await address(max)).address;
    expect(first).toMatch(/^aufgaben\+[a-z0-9]{12}@firma\.at$/);
    expect((await address(max)).address).toBe(first);
    expect(first).not.toBe(`aufgaben+${KEY}@firma.at`);
  });

  it("gets a new key: mails to the old address are dropped", async () => {
    const renewed = (
      await post(t.app, "/api/me/mail-address/renew").set("Cookie", anna).expect(200)
    ).body as MailAddress;
    expect(renewed.address).toMatch(/^aufgaben\+[a-z0-9]{12}@firma\.at$/);
    expect(renewed.address).not.toBe(`aufgaben+${KEY}@firma.at`);
    expect(await address(anna)).toEqual(renewed);
    expect(await accept(mail({}))).toEqual({ created: false, reason: "KEY" });
    created(await accept(mail({ to: renewed.address ?? "" })));
  });

  it("needs a session", async () => {
    await get(t.app, "/api/me/mail-address").expect(401);
    await post(t.app, "/api/me/mail-address/renew").expect(401);
    const { token } = (
      await post(t.app, "/api/auth/tokens")
        .set("Cookie", anna)
        .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort" })
        .expect(201)
    ).body as { token: string };
    for (const call of [
      get(t.app, "/api/me/mail-address"),
      post(t.app, "/api/me/mail-address/renew"),
    ]) {
      const response = await call.set("Authorization", `Bearer ${token}`).expect(403);
      expect(response.body).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    }
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: annaId } })).mailKey).toBe(KEY);
  });
});

import type { PushConfig, PushDevice, SystemInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SESSIONS_CLEANUP_JOB, SessionsCleanup } from "../src/auth/sessions.cleanup.js";
import { DeliveriesService } from "../src/channels/deliveries.service.js";
import {
  type PushMessage,
  type PushOutcome,
  PushSender,
  type PushTarget,
} from "../src/channels/senders.js";
import { QueueService } from "../src/queue/queue.service.js";
import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Push messages (D5): the admin switches push on, a user signs up devices, and what the user
// wants as push goes to every device. A fake takes the place of the push services.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

class FakePushSender extends PushSender {
  readonly sent: { target: PushTarget; message: PushMessage }[] = [];
  /** What each address answers. */
  readonly answers = new Map<string, PushOutcome>();
  send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    this.sent.push({ target, message });
    return Promise.resolve(this.answers.get(target.endpoint) ?? "sent");
  }
}

let t: TestApp;
const push = new FakePushSender();
type Who = "admin" | "max" | "tom";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

const device = (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
  label: "Chrome auf Android",
});

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(PushSender).useValue(push));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  push.sent.length = 0;
  push.answers.clear();
  for (const who of ["admin", "max", "tom"] as const) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: `${who.slice(0, 1).toUpperCase()}${who.slice(1)}`,
        role: who === "admin" ? "ADMIN" : "MEMBER",
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.max)
      .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.max)
    .send({ users: [{ userId: ids.tom, role: "EDIT" }] })
    .expect(200);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const switchOn = () =>
  put(t.app, "/api/system/push").set("Cookie", cookies.admin).send({ enabled: true }).expect(200);
const config = async (who: Who) =>
  (await get(t.app, "/api/push/config").set("Cookie", cookies[who]).expect(200)).body as PushConfig;
const devices = async (who: Who) =>
  (await get(t.app, "/api/push/subscriptions").set("Cookie", cookies[who]).expect(200))
    .body as PushDevice[];

describe("push under Einstellungen → System (D5)", () => {
  it("makes the keys when switched on the first time; the private one never comes back", async () => {
    expect(await config("max")).toEqual({ enabled: false, publicKey: null });
    const info = (await switchOn()).body as SystemInfo;
    expect(info.push).toMatchObject({
      enabled: true,
      subject: "mailto:admin@example.com",
      devices: 0,
    });
    expect(info.push.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(await config("max")).toEqual({ enabled: true, publicKey: info.push.publicKey });
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "push" } });
    const sealed = (row.value as { privateSealed: string }).privateSealed;
    expect(sealed).toMatch(/^v1\./);
    const shown = JSON.stringify(
      (await get(t.app, "/api/system").set("Cookie", cookies.admin)).body,
    );
    expect(shown).not.toContain("privateSealed");
    expect(shown).not.toContain("privateKey");
    expect(shown).not.toContain(sealed);

    // Off and on again keeps the keys; the contact can change.
    await put(t.app, "/api/system/push")
      .set("Cookie", cookies.admin)
      .send({ enabled: false, subject: "https://hakerl.example.at" })
      .expect(200);
    expect(await config("max")).toEqual({ enabled: false, publicKey: null });
    const again = (await switchOn()).body as SystemInfo;
    expect(again.push.publicKey).toBe(info.push.publicKey);
    expect(again.push.subject).toBe("https://hakerl.example.at");
    await put(t.app, "/api/system/push")
      .set("Cookie", cookies.admin)
      .send({ subject: "kein-kontakt" })
      .expect(400);
  });

  it("is for admins only", async () => {
    await put(t.app, "/api/system/push")
      .set("Cookie", cookies.max)
      .send({ enabled: true })
      .expect(403);
    await post(t.app, "/api/system/push/keys").set("Cookie", cookies.max).expect(403);
    await put(t.app, "/api/system/push").send({ enabled: true }).expect(401);
    expect(await config("max")).toEqual({ enabled: false, publicKey: null });
  });

  it("removes every device with new keys", async () => {
    const first = ((await switchOn()).body as SystemInfo).push.publicKey;
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.max)
      .send(device("a"))
      .expect(200);
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.tom)
      .send(device("b"))
      .expect(200);
    const renewed = (
      await post(t.app, "/api/system/push/keys").set("Cookie", cookies.admin).expect(200)
    ).body as SystemInfo;
    expect(renewed.push.publicKey).not.toBe(first);
    expect(renewed.push.devices).toBe(0);
    expect(await devices("max")).toEqual([]);
  });
});

describe("the devices of a user (D5)", () => {
  it("are refused while push is off", async () => {
    const refused = await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.max)
      .send(device("a"))
      .expect(409);
    expect(refused.body.code).toBe("PUSH_NOT_SET_UP");
  });

  it("take only an address at a known push service, with https", async () => {
    await switchOn();
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/a",
      "https://fcm.googleapis.com:8443/fcm/send/a",
      "https://example.com/push",
      "https://127.0.0.1/push",
      "https://push.apple.com.boese.example/x",
      "https://user:pw@fcm.googleapis.com/fcm/send/a",
      "kein-link",
    ]) {
      await post(t.app, "/api/push/subscriptions")
        .set("Cookie", cookies.max)
        .send({ ...device("a"), endpoint })
        .expect(400);
    }
    for (const keys of [
      { p256dh: "kurz", auth: "a".repeat(22) },
      { p256dh: "B".repeat(87), auth: "a" },
      { p256dh: "B".repeat(86) + "$", auth: "a".repeat(22) },
    ]) {
      await post(t.app, "/api/push/subscriptions")
        .set("Cookie", cookies.max)
        .send({ ...device("a"), keys })
        .expect(400);
    }
    expect(await devices("max")).toEqual([]);
    // The services of Apple and Microsoft have subdomains.
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.max)
      .send({ ...device("a"), endpoint: "https://api.push.apple.com/3/device/abc" })
      .expect(200);
  });

  it("are listed and removed by their owner only", async () => {
    await switchOn();
    const mine = (
      await post(t.app, "/api/push/subscriptions")
        .set("Cookie", cookies.max)
        .send(device("a"))
        .expect(200)
    ).body as PushDevice;
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.tom)
      .send(device("b"))
      .expect(200);
    expect(await devices("max")).toEqual([
      expect.objectContaining({ id: mine.id, label: "Chrome auf Android", current: true }),
    ]);
    // Another session of Max sees the device, but not as its own.
    const other = await t.login("max@example.com");
    const seen = (await get(t.app, "/api/push/subscriptions").set("Cookie", other).expect(200))
      .body as PushDevice[];
    expect(seen).toEqual([expect.objectContaining({ id: mine.id, current: false })]);
    // Tom cannot remove it: for him it does not exist.
    await del(t.app, `/api/push/subscriptions/${mine.id}`).set("Cookie", cookies.tom).expect(404);
    await del(t.app, `/api/push/subscriptions/${mine.id}`).set("Cookie", cookies.max).expect(204);
    expect(await devices("max")).toEqual([]);
    expect(await devices("tom")).toHaveLength(1);
  });

  it("need a session, and the CSRF header for changes", async () => {
    await switchOn();
    await get(t.app, "/api/push/config").expect(401);
    await get(t.app, "/api/push/subscriptions").expect(401);
    await post(t.app, "/api/push/subscriptions").send(device("a")).expect(401);
    const { default: request } = await import("supertest");
    await request(t.app.getHttpServer())
      .post("/api/push/subscriptions")
      .set("Cookie", cookies.max)
      .send(device("a"))
      .expect(403);
    expect(await devices("max")).toEqual([]);
  });

  it("go with the session that signed them up", async () => {
    await switchOn();
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.max)
      .send(device("a"))
      .expect(200);
    await post(t.app, "/api/auth/logout").set("Cookie", cookies.max).expect(204);
    expect(await t.prisma.pushSubscription.count()).toBe(0);
  });
});

describe("corners found by the review of phase 9 (D5)", () => {
  it("keep at most ten devices a person: the oldest goes", async () => {
    await switchOn();
    const session = await t.prisma.session.findFirstOrThrow({ where: { userId: ids.max } });
    for (let index = 0; index < 10; index += 1) {
      await t.prisma.pushSubscription.create({
        data: {
          userId: ids.max,
          sessionId: session.id,
          endpoint: `https://fcm.googleapis.com/fcm/send/old-${String(index)}`,
          p256dh: "B".repeat(87),
          auth: "a".repeat(22),
          createdAt: new Date(Date.UTC(2026, 0, 1 + index)),
        },
      });
    }
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.max)
      .send(device("new"))
      .expect(200);
    const left = await t.prisma.pushSubscription.findMany({
      where: { userId: ids.max },
      select: { endpoint: true },
    });
    expect(left).toHaveLength(10);
    const endpoints = left.map((entry) => entry.endpoint);
    expect(endpoints).toContain("https://fcm.googleapis.com/fcm/send/new");
    expect(endpoints).not.toContain("https://fcm.googleapis.com/fcm/send/old-0");
  });

  it("go to no device of a session that ran out, and go with it at the cleanup", async () => {
    await switchOn();
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.tom)
      .send(device("a"))
      .expect(200);
    // Tom did not come back for 31 days: his session ran out, its row is still there.
    const away = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    await t.prisma.session.updateMany({ where: { userId: ids.tom }, data: { lastUsedAt: away } });
    const id = (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookies.max)
        .send({ title: "Router tauschen" })
        .expect(201)
    ).body.id as string;
    await post(t.app, `/api/tasks/${id}/comments`)
      .set("Cookie", cookies.max)
      .send({ body: "@Tom bitte ansehen", mentionIds: [ids.tom] })
      .expect(201);
    await t.app.get(DeliveriesService).run();
    expect(push.sent).toEqual([]);
    expect(await t.app.get(SessionsCleanup).removeExpired()).toBe(1);
    expect(await t.prisma.pushSubscription.count({ where: { userId: ids.tom } })).toBe(0);
    // Max's session is in use: it stays.
    expect(await t.prisma.session.count({ where: { userId: ids.max } })).toBe(1);
    expect(t.app.get(QueueService).jobNames).toContain(SESSIONS_CLEANUP_JOB);
  });
});

describe("push messages (D5)", () => {
  const mention = async () => {
    const id = (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookies.max)
        .send({ title: "Router tauschen" })
        .expect(201)
    ).body.id as string;
    await post(t.app, `/api/tasks/${id}/comments`)
      .set("Cookie", cookies.max)
      .send({ body: "@Tom bitte ansehen", mentionIds: [ids.tom] })
      .expect(201);
    return id;
  };

  it("go to every device of the person, as the bell says it, with the path to the task", async () => {
    await switchOn();
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.tom)
      .send(device("a"))
      .expect(200);
    const second = await t.login("tom@example.com");
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", second)
      .send(device("b"))
      .expect(200);
    const id = await mention();
    expect(await t.app.get(DeliveriesService).run()).toMatchObject({ sent: 1 });
    const notification = await t.prisma.notification.findFirstOrThrow({
      where: { userId: ids.tom, type: "MENTIONED" },
    });
    expect(push.sent.map((entry) => entry.target.endpoint).sort()).toEqual([
      "https://fcm.googleapis.com/fcm/send/a",
      "https://fcm.googleapis.com/fcm/send/b",
    ]);
    expect(push.sent[0]?.message).toEqual({
      title: "Hakerl",
      body: "Max hat dich in „Router tauschen“ erwähnt",
      url: `/tasks/${id}?notification=${notification.id}`,
      notificationId: notification.id,
      tag: id,
    });
    const [stored] = await t.prisma.pushSubscription.findMany({ where: { userId: ids.tom } });
    expect(stored?.lastSuccessAt).not.toBeNull();
  });

  it("do not go with push switched off for the kind", async () => {
    await switchOn();
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.tom)
      .send(device("a"))
      .expect(200);
    await put(t.app, "/api/notifications/settings")
      .set("Cookie", cookies.tom)
      .send({ types: { MENTIONED: { push: false } } })
      .expect(200);
    await mention();
    await t.app.get(DeliveriesService).run();
    expect(push.sent).toEqual([]);
  });

  it("remove a device its push service has forgotten", async () => {
    await switchOn();
    await post(t.app, "/api/push/subscriptions")
      .set("Cookie", cookies.tom)
      .send(device("a"))
      .expect(200);
    push.answers.set("https://fcm.googleapis.com/fcm/send/a", "gone");
    await mention();
    expect(await t.app.get(DeliveriesService).run()).toMatchObject({ skipped: 1 });
    expect(await devices("tom")).toEqual([]);
  });

  it("tell the settings whether push is there", async () => {
    const before = await get(t.app, "/api/notifications/settings").set("Cookie", cookies.tom);
    expect(before.body.available).toEqual({ email: false, push: false });
    await switchOn();
    const after = await get(t.app, "/api/notifications/settings").set("Cookie", cookies.tom);
    expect(after.body.available).toEqual({ email: false, push: true });
  });
});

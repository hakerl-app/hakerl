import type { AddressInfo } from "node:net";

import { type LiveEvent, TAB_HEADER, type UpdateMailInboxRequest } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { StubWebhookSender, WebhookSender } from "../src/webhooks/webhook-sender.js";
import { createTestApp, del, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// D6 for the things of Phase 13 (plan step 17): access tokens, the calendar
// subscription and webhooks appear in the other windows of the same user; nobody else hears
// of them, and no message carries a secret.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const TAB = "tab-a";

let t: TestApp;
let port: number;
let chef: string;
let anna: string;
let max: string;
const open: WebSocket[] = [];

interface Inbox {
  readonly messages: LiveEvent[];
}

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) =>
    builder.overrideProvider(WebhookSender).useValue(new StubWebhookSender()),
  );
  await t.app.listen(0, "127.0.0.1");
  port = (t.app.getHttpServer().address() as AddressInfo).port;
});

beforeEach(async () => {
  for (const socket of open.splice(0)) socket.terminate();
  await resetDatabase(t.prisma);
  await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
  await t.createUser({ email: "anna@example.com", name: "Anna Kern" });
  await t.createUser({ email: "max@example.com", name: "Max Steiner" });
  chef = await t.login("chef@example.com");
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
  await put(t.app, "/api/system/webhooks")
    .set("Cookie", chef)
    .send({ enabled: true, internalHosts: [] })
    .expect(200);
});

afterAll(async () => {
  for (const socket of open.splice(0)) socket.terminate();
  await t.close();
  delete process.env["APP_SECRET"];
});

async function connect(cookie: string): Promise<Inbox> {
  const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live`, {
    headers: { Cookie: cookie, Origin: `http://127.0.0.1:${String(port)}` },
  });
  open.push(socket);
  const messages: LiveEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    socket.on("message", (data: Buffer) => {
      const event = JSON.parse(data.toString()) as LiveEvent;
      if (event.type === "hello") resolve();
      else messages.push(event);
    });
    socket.on("error", reject);
  });
  return { messages };
}

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Waits up to 2 s for a "me" event from the tab, after the first `since` messages. */
async function meFromTab(inbox: Inbox, since: number): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (
      inbox.messages
        .slice(since)
        .some((event) => event.type === "me" && "origin" in event && event.origin === TAB)
    ) {
      return;
    }
    await pause(20);
  }
  throw new Error(`No "me" from ${TAB}; there came ${JSON.stringify(inbox.messages.slice(since))}`);
}

describe("live hints for tokens, calendar subscription and webhooks (D6, F4, F5)", () => {
  it("reach the other windows of the user, with the tab, and nobody else", async () => {
    const other = await connect(anna);
    const stranger = await connect(max);
    const asAnna = <T extends { set: (name: string, value: string) => T }>(request: T) =>
      request.set("Cookie", anna).set(TAB_HEADER, TAB);
    const secrets: string[] = [];

    // An access token: made and revoked.
    let since = other.messages.length;
    const token = (
      await asAnna(post(t.app, "/api/auth/tokens"))
        .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort" })
        .expect(201)
    ).body as { info: { id: string }; token: string };
    secrets.push(token.token);
    await meFromTab(other, since);
    since = other.messages.length;
    await asAnna(del(t.app, `/api/auth/tokens/${token.info.id}`)).expect(204);
    await meFromTab(other, since);

    // The calendar subscription: made, changed, deleted.
    since = other.messages.length;
    const feed = (
      await asAnna(post(t.app, "/api/calendar/feed")).send({ scope: "VISIBLE" }).expect(201)
    ).body as { url: string };
    secrets.push(feed.url.slice(feed.url.lastIndexOf("/") + 1, -4));
    await meFromTab(other, since);
    since = other.messages.length;
    await asAnna(patch(t.app, "/api/calendar/feed")).send({ scope: "ASSIGNED" }).expect(200);
    await meFromTab(other, since);
    since = other.messages.length;
    await asAnna(del(t.app, "/api/calendar/feed")).expect(204);
    await meFromTab(other, since);

    // A webhook: made, switched off, deleted.
    since = other.messages.length;
    const webhook = (
      await asAnna(post(t.app, "/api/webhooks"))
        .send({
          url: "https://hooks.example.com/hakerl/abcd",
          projectId: null,
          events: ["task.created"],
          password: "ein-langes-passwort",
        })
        .expect(201)
    ).body as { webhook: { id: string }; secret: string };
    secrets.push(webhook.secret);
    await meFromTab(other, since);
    since = other.messages.length;
    await asAnna(patch(t.app, `/api/webhooks/${webhook.webhook.id}`))
      .send({ active: false })
      .expect(200);
    await meFromTab(other, since);
    since = other.messages.length;
    await asAnna(del(t.app, `/api/webhooks/${webhook.webhook.id}`)).expect(204);
    await meFromTab(other, since);

    // Max heard nothing of it, and no message carries a secret.
    await pause(200);
    expect(stranger.messages.filter((event) => event.type === "me")).toEqual([]);
    for (const secret of secrets) {
      expect(secret.length).toBeGreaterThan(10);
      expect(JSON.stringify(other.messages)).not.toContain(secret);
    }
  });
});

/** Waits up to 2 s until an event of this type came after the first `since` messages. */
async function eventOf(type: LiveEvent["type"], inbox: Inbox, since: number): Promise<void> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (inbox.messages.slice(since).some((event) => event.type === type)) return;
    await pause(20);
  }
  throw new Error(`No "${type}"; there came ${JSON.stringify(inbox.messages.slice(since))}`);
}

describe("live hints for the sign-in with Microsoft and the mailbox (D6, F2, F6)", () => {
  it("tell everybody that settings changed, and nothing of what they are", async () => {
    const other = await connect(chef);
    const member = await connect(anna);
    const password = "postfach-passwort-1234";
    const mailbox: UpdateMailInboxRequest = {
      enabled: true,
      address: "aufgaben@firma.at",
      host: "imap.firma.at",
      port: 993,
      security: "TLS",
      user: "aufgaben@firma.at",
      password,
      folder: "INBOX",
      requireKey: true,
    };
    let since = other.messages.length;
    await put(t.app, "/api/system/mail-inbox").set("Cookie", chef).send(mailbox).expect(200);
    await eventOf("settings", other, since);
    await eventOf("settings", member, 0);

    // The own address: a new key reaches the own windows only, and the key is not in it.
    since = member.messages.length;
    const heard = other.messages.length;
    const renewed = (
      await post(t.app, "/api/me/mail-address/renew").set("Cookie", anna).expect(200)
    ).body as { address: string };
    await eventOf("me", member, since);
    const key = renewed.address.slice("aufgaben+".length, renewed.address.indexOf("@"));
    expect(key).toHaveLength(12);

    since = other.messages.length;
    await put(t.app, "/api/system/app")
      .set("Cookie", chef)
      .send({ publicUrl: "https://hakerl.firma.at" })
      .expect(200);
    await put(t.app, "/api/system/microsoft")
      .set("Cookie", chef)
      .send({
        enabled: true,
        tenantId: "11111111-1111-4111-8111-111111111111",
        clientId: "22222222-2222-4222-8222-222222222222",
        clientSecret: "client-geheimnis-5678",
      })
      .expect(200);
    await eventOf("settings", other, since);

    await pause(200);
    expect(other.messages.slice(heard).filter((event) => event.type === "me")).toEqual([]);
    const all = JSON.stringify([...other.messages, ...member.messages]);
    for (const secret of [password, key, "client-geheimnis-5678", "firma.at"]) {
      expect(all).not.toContain(secret);
    }
  });
});

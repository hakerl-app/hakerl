import { createHmac } from "node:crypto";

import type {
  CreatedWebhook,
  ProjectInfo,
  WebhookDeliveryInfo,
  WebhookInfo,
  WebhookPayload,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SendFailure } from "../src/channels/senders.js";
import { WebhookDeliveriesService } from "../src/webhooks/webhook-deliveries.service.js";
import { StubWebhookSender, WebhookSender } from "../src/webhooks/webhook-sender.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Webhooks (F5, spec 4.15, plan step 8): the admin allows them; a
// user makes one with the password; events of the history go out signed, with ids only, and
// only what the owner sees right then.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const PASSWORD = "ein-langes-passwort";
const URL_ = "https://hooks.example.com/hakerl/abcd";

let t: TestApp;
let stub: StubWebhookSender;
let admin: string;
let anna: string;
let max: string;
let annaId: string;
let maxId: string;
let project: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  stub = new StubWebhookSender();
  t = await createTestApp((builder) => builder.overrideProvider(WebhookSender).useValue(stub));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  stub.sent.length = 0;
  stub.failWith = null;
  await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  maxId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  admin = await t.login("chef@example.com");
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
  await put(t.app, "/api/system/webhooks")
    .set("Cookie", admin)
    .send({ enabled: true, internalHosts: [] })
    .expect(200);
  project = (
    (
      await post(t.app, "/api/projects")
        .set("Cookie", anna)
        .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
        .expect(201)
    ).body as ProjectInfo
  ).id;
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

async function makeWebhook(
  cookie: string,
  extra: Partial<{ url: string; projectId: string | null; events: string[] }> = {},
): Promise<CreatedWebhook> {
  return (
    await post(t.app, "/api/webhooks")
      .set("Cookie", cookie)
      .send({ url: URL_, projectId: null, events: ["task.created"], password: PASSWORD, ...extra })
      .expect(201)
  ).body as CreatedWebhook;
}
async function task(cookie: string, projectId: string, title: string) {
  return (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookie)
      .send({ title })
      .expect(201)
  ).body.id as string;
}
const deliveries = () => t.app.get(WebhookDeliveriesService);
const sentEvents = () => stub.sent.map((entry) => entry.headers["x-hakerl-event"]);

describe("the switch of the admin (F5)", () => {
  it("is off at first, only for admins, and closes the webhooks of everybody", async () => {
    await resetDatabase(t.prisma);
    await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
    await t.createUser({ email: "anna@example.com", name: "Anna Kern" });
    admin = await t.login("chef@example.com");
    anna = await t.login("anna@example.com");
    expect(
      (await get(t.app, "/api/system/webhooks").set("Cookie", admin).expect(200)).body,
    ).toEqual({ enabled: false, internalHosts: [] });
    expect((await get(t.app, "/api/webhooks/status").set("Cookie", anna).expect(200)).body).toEqual(
      { enabled: false },
    );
    const off = await get(t.app, "/api/webhooks").set("Cookie", anna).expect(409);
    expect(off.body).toMatchObject({ code: "WEBHOOKS_OFF" });
    await post(t.app, "/api/webhooks")
      .set("Cookie", anna)
      .send({ url: URL_, projectId: null, events: ["task.created"], password: PASSWORD })
      .expect(409);
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", anna)
      .send({ enabled: true, internalHosts: [] })
      .expect(403);
    const saved = await put(t.app, "/api/system/webhooks")
      .set("Cookie", admin)
      .send({ enabled: true, internalHosts: ["N8N.intern", "n8n.intern", "10.0.0.5"] })
      .expect(200);
    expect(saved.body).toEqual({ enabled: true, internalHosts: ["n8n.intern", "10.0.0.5"] });
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", admin)
      .send({ enabled: true, internalHosts: ["http://evil/"] })
      .expect(400);
    const audit = await t.prisma.auditEvent.findMany({ where: { kind: "WEBHOOK_SETTINGS" } });
    expect(audit.map((entry) => entry.details)).toEqual([
      { enabled: true, hostsChanged: true, hosts: 2 },
    ]);
  });
});

describe("making a webhook (F5)", () => {
  it("asks for the password, seals address and secret, and shows the secret once", async () => {
    const wrong = await post(t.app, "/api/webhooks")
      .set("Cookie", anna)
      .send({ url: URL_, projectId: null, events: ["task.created"], password: "falsch-falsch" })
      .expect(400);
    expect(wrong.body).toMatchObject({ code: "WRONG_PASSWORD" });
    const made = await makeWebhook(anna, { events: ["task.done", "task.created", "task.done"] });
    expect(made.secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(made.webhook).toMatchObject({
      host: "hooks.example.com",
      hint: "abcd",
      projectId: null,
      events: ["task.created", "task.done"],
      active: true,
      failures: 0,
    });
    const stored = await t.prisma.webhook.findUniqueOrThrow({ where: { id: made.webhook.id } });
    expect(JSON.stringify(stored)).not.toContain(URL_);
    expect(JSON.stringify(stored)).not.toContain(made.secret);
    const list = (await get(t.app, "/api/webhooks").set("Cookie", anna).expect(200))
      .body as WebhookInfo[];
    expect(list).toEqual([made.webhook]);
    expect(JSON.stringify(list)).not.toContain(made.secret);
    // Others see nothing of it and can do nothing with it.
    expect((await get(t.app, "/api/webhooks").set("Cookie", max).expect(200)).body).toEqual([]);
    await patch(t.app, `/api/webhooks/${made.webhook.id}`)
      .set("Cookie", max)
      .send({ active: false })
      .expect(404);
    await del(t.app, `/api/webhooks/${made.webhook.id}`).set("Cookie", max).expect(404);
    await post(t.app, `/api/webhooks/${made.webhook.id}/test`).set("Cookie", max).expect(404);
    await get(t.app, `/api/webhooks/${made.webhook.id}/deliveries`).set("Cookie", max).expect(404);
  });

  it("refuses addresses in the own network, without HTTPS or on another port", async () => {
    const reason = async (url: string) =>
      (
        await post(t.app, "/api/webhooks")
          .set("Cookie", anna)
          .send({ url, projectId: null, events: ["task.created"], password: PASSWORD })
          .expect(400)
      ).body as { code: string; reason: string };
    expect(await reason("http://hooks.example.com/x")).toMatchObject({
      code: "WEBHOOK_ADDRESS_REFUSED",
      reason: "only https",
    });
    expect((await reason("https://hooks.example.com:8443/x")).reason).toBe("only port 443");
    expect((await reason("https://127.0.0.1/x")).reason).toBe("address in the own network");
    expect((await reason("https://[::1]/x")).reason).toBe("address in the own network");
    expect((await reason("https://10.0.0.5/x")).reason).toBe("address in the own network");
    // A host the admin names may be reached in the own network, also over HTTP.
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", admin)
      .send({ enabled: true, internalHosts: ["n8n.intern"] })
      .expect(200);
    await makeWebhook(anna, { url: "http://n8n.intern:5678/webhook/hakerl" });
  });

  it("is for one project the user may read, or for all; at most ten a person", async () => {
    const foreign = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", max)
          .send({ name: "Geheim", visibility: "PRIVATE" })
          .expect(201)
      ).body as ProjectInfo
    ).id;
    await post(t.app, "/api/webhooks")
      .set("Cookie", anna)
      .send({ url: URL_, projectId: foreign, events: ["task.created"], password: PASSWORD })
      .expect(404);
    await makeWebhook(anna, { projectId: project });
    for (let n = 1; n < 10; n++) await makeWebhook(anna);
    const beyond = await post(t.app, "/api/webhooks")
      .set("Cookie", anna)
      .send({ url: URL_, projectId: null, events: ["task.created"], password: PASSWORD })
      .expect(400);
    expect(beyond.body).toMatchObject({ code: "TOO_MANY_WEBHOOKS" });
    await post(t.app, "/api/webhooks")
      .set("Cookie", anna)
      .send({ url: URL_, projectId: null, events: [], password: PASSWORD })
      .expect(400);
  });
});

describe("events of a webhook (F5)", () => {
  it("arrive signed, with ids only, for the kinds the webhook wants", async () => {
    const { secret, webhook } = await makeWebhook(anna, {
      projectId: project,
      events: ["task.created", "task.done", "task.changed", "task.column", "comment.created"],
    });
    const id = await task(anna, project, "Angebot schicken");
    await deliveries().run();
    expect(sentEvents()).toEqual(["task.created"]);
    const [first] = stub.sent;
    expect(first?.url).toBe(URL_);
    const headers = first?.headers ?? {};
    const body = first?.body ?? "";
    const expected = `sha256=${createHmac("sha256", secret)
      .update(`${headers["x-hakerl-timestamp"] ?? ""}.${body}`)
      .digest("hex")}`;
    expect(headers["x-hakerl-signature"]).toBe(expected);
    const payload = JSON.parse(body) as WebhookPayload;
    expect(payload).toEqual({
      id: headers["x-hakerl-delivery"],
      event: "task.created",
      occurredAt: expect.any(String) as string,
      taskId: id,
      projectId: project,
      actorId: annaId,
    });
    expect(body).not.toContain("Angebot");

    stub.sent.length = 0;
    // The description is no event; the title is.
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", anna)
      .send({ description: "x" })
      .expect(200);
    await patch(t.app, `/api/tasks/${id}`).set("Cookie", anna).send({ title: "Neu" }).expect(200);
    await post(t.app, `/api/tasks/${id}/comments`)
      .set("Cookie", anna)
      .send({ body: "Erledigt bis Freitag" })
      .expect(201);
    await patch(t.app, `/api/tasks/${id}`).set("Cookie", anna).send({ done: true }).expect(200);
    await deliveries().run();
    expect(sentEvents()).toEqual(["task.changed", "comment.created", "task.done"]);
    const list = (
      await get(t.app, `/api/webhooks/${webhook.id}/deliveries`).set("Cookie", anna).expect(200)
    ).body as WebhookDeliveryInfo[];
    expect(list.every((entry) => entry.state === "SENT")).toBe(true);
    expect(list).toHaveLength(4);
  });

  it("go only out about what the owner sees when sending", async () => {
    const { webhook } = await makeWebhook(anna, { events: ["task.created", "project.created"] });
    // Max's private project: Anna does not see it; not even a trace of it is written.
    const own = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", max)
          .send({ name: "Geheim", visibility: "PRIVATE" })
          .expect(201)
      ).body as ProjectInfo
    ).id;
    await task(max, own, "Geheime Aufgabe");
    expect(
      (await get(t.app, `/api/webhooks/${webhook.id}/deliveries`).set("Cookie", anna).expect(200))
        .body,
    ).toEqual([]);
    const run = await deliveries().run();
    expect(stub.sent).toEqual([]);
    expect(run).toMatchObject({ sent: 0, dropped: 0 });
    // Her own new project she sees: that one goes out.
    await post(t.app, "/api/projects")
      .set("Cookie", anna)
      .send({ name: "Neu", visibility: "PRIVATE" })
      .expect(201);
    await deliveries().run();
    expect(sentEvents()).toEqual(["project.created"]);
    // Shared with Anna when it happens, but no more when it is sent: left out as well.
    await put(t.app, `/api/projects/${own}/shares`)
      .set("Cookie", max)
      .send({ users: [{ userId: annaId, role: "READ" }] })
      .expect(200);
    await task(max, own, "Noch eine");
    await put(t.app, `/api/projects/${own}/shares`)
      .set("Cookie", max)
      .send({ users: [] })
      .expect(200);
    stub.sent.length = 0;
    expect(await deliveries().run()).toMatchObject({ sent: 0, dropped: 1 });
    expect(stub.sent).toEqual([]);
    expect(maxId).not.toBe(annaId);
  });

  it("of a moved task belong to the project it moved to", async () => {
    const target = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", anna)
          .send({ name: "Ziel", visibility: "PRIVATE" })
          .expect(201)
      ).body as ProjectInfo
    ).id;
    await makeWebhook(anna, { projectId: target, events: ["task.moved"] });
    const id = await task(anna, project, "Wandert");
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", anna)
      .send({ projectId: target })
      .expect(200);
    await deliveries().run();
    expect(sentEvents()).toEqual(["task.moved"]);
    expect(JSON.parse(stub.sent[0]?.body ?? "{}")).toMatchObject({
      taskId: id,
      projectId: target,
    });
  });

  it("include no test while the admin has switched webhooks off", async () => {
    const { webhook } = await makeWebhook(anna);
    await post(t.app, `/api/webhooks/${webhook.id}/test`).set("Cookie", anna).expect(202);
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", admin)
      .send({ enabled: false, internalHosts: [] })
      .expect(200);
    expect(await deliveries().run()).toMatchObject({ sent: 0, dropped: 1 });
    expect(stub.sent).toEqual([]);
  });

  it("not tried in a run whose time is up wait for the next one, without counting a try", async () => {
    await makeWebhook(anna, { projectId: project });
    await task(anna, project, "Eins");
    await task(anna, project, "Zwei");
    expect(await deliveries().run(new Date(), 0)).toMatchObject({ sent: 0, dropped: 0 });
    expect(await t.prisma.webhookDelivery.findMany()).toEqual([
      expect.objectContaining({ state: "PENDING", attempts: 0 }),
      expect.objectContaining({ state: "PENDING", attempts: 0 }),
    ]);
    expect(await deliveries().run()).toMatchObject({ sent: 2 });
  });

  it("are not written while webhooks are off, and wait no more once switched off", async () => {
    await makeWebhook(anna, { projectId: project });
    await task(anna, project, "Eins");
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", admin)
      .send({ enabled: false, internalHosts: [] })
      .expect(200);
    await task(anna, project, "Zwei");
    expect(await t.prisma.webhookDelivery.count()).toBe(1);
    await deliveries().run();
    expect(stub.sent).toEqual([]);
    expect((await t.prisma.webhookDelivery.findFirstOrThrow()).state).toBe("DROPPED");
  });

  it("stop for a blocked owner and for a webhook switched off", async () => {
    const { webhook } = await makeWebhook(anna, { projectId: project });
    await task(anna, project, "Eins");
    await patch(t.app, `/api/webhooks/${webhook.id}`)
      .set("Cookie", anna)
      .send({ active: false })
      .expect(200);
    await task(anna, project, "Zwei");
    await deliveries().run();
    expect(stub.sent).toEqual([]);
    await patch(t.app, `/api/webhooks/${webhook.id}`)
      .set("Cookie", anna)
      .send({ active: true })
      .expect(200);
    await task(anna, project, "Drei");
    await patch(t.app, `/api/users/${annaId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(200);
    await deliveries().run();
    expect(stub.sent).toEqual([]);
    expect((await t.prisma.webhookDelivery.findMany()).map((entry) => entry.state).sort()).toEqual([
      "DROPPED",
      "DROPPED",
    ]);
  });

  it("are tried again after 1, 5, 30 and 120 minutes, then given up", async () => {
    await makeWebhook(anna, { projectId: project });
    await task(anna, project, "Eins");
    stub.failWith = new SendFailure("webhook 503");
    let now = new Date();
    const delivery = () => t.prisma.webhookDelivery.findFirstOrThrow();
    for (const minutes of [1, 5, 30, 120]) {
      expect(await deliveries().run(now)).toMatchObject({ retried: 1 });
      const waiting = await delivery();
      expect(waiting.state).toBe("PENDING");
      // Each delivery keeps its own clock: the run's start and the time passed since.
      const wait = waiting.nextAt.getTime() - now.getTime();
      expect(wait).toBeGreaterThanOrEqual(minutes * 60_000);
      expect(wait).toBeLessThan(minutes * 60_000 + 5_000);
      now = new Date(waiting.nextAt.getTime());
    }
    expect(await deliveries().run(now)).toMatchObject({ failed: 1 });
    expect(await delivery()).toMatchObject({
      state: "FAILED",
      attempts: 5,
      lastError: "webhook 503",
    });
    const webhook = await t.prisma.webhook.findFirstOrThrow();
    expect(webhook).toMatchObject({ failures: 5, lastError: "webhook 503", disabledAt: null });
    // A failure that trying again cannot help is given up at once.
    stub.failWith = new SendFailure("webhook 404", true);
    await task(anna, project, "Zwei");
    expect(await deliveries().run()).toMatchObject({ failed: 1 });
  });

  it("switch the webhook off after 20 failures in a row, and say so", async () => {
    const { webhook } = await makeWebhook(anna, { projectId: project });
    await t.prisma.webhook.update({ where: { id: webhook.id }, data: { failures: 19 } });
    await task(anna, project, "Eins");
    await task(anna, project, "Zwei");
    stub.failWith = new SendFailure("webhook 500");
    await deliveries().run();
    const off = (await get(t.app, "/api/webhooks").set("Cookie", anna).expect(200))
      .body as WebhookInfo[];
    expect(off[0]).toMatchObject({ failures: 20, lastError: "webhook 500" });
    expect(off[0]?.disabledAt).not.toBe(null);
    expect(await t.prisma.auditEvent.count({ where: { kind: "WEBHOOK_DISABLED" } })).toBe(1);
    // What waited for it is left out; nothing new is written.
    await task(anna, project, "Drei");
    expect(await t.prisma.webhookDelivery.count({ where: { state: "PENDING" } })).toBe(0);
    // Switched on again by its owner: a fresh start.
    stub.failWith = null;
    const again = await patch(t.app, `/api/webhooks/${webhook.id}`)
      .set("Cookie", anna)
      .send({ active: true })
      .expect(200);
    expect(again.body).toMatchObject({ failures: 0, disabledAt: null });
  });

  it("include a test on request, at most five a minute", async () => {
    const { webhook } = await makeWebhook(anna);
    for (let n = 0; n < 5; n++) {
      await post(t.app, `/api/webhooks/${webhook.id}/test`).set("Cookie", anna).expect(202);
    }
    const limited = await post(t.app, `/api/webhooks/${webhook.id}/test`)
      .set("Cookie", anna)
      .expect(429);
    expect(limited.body).toMatchObject({ code: "WEBHOOK_TEST_RATE_LIMITED" });
    await deliveries().run();
    expect(sentEvents()).toEqual(["ping", "ping", "ping", "ping", "ping"]);
  });

  it("are written to the audit log when made, changed and deleted", async () => {
    const { webhook } = await makeWebhook(anna, { projectId: project });
    await patch(t.app, `/api/webhooks/${webhook.id}`)
      .set("Cookie", anna)
      .send({ events: ["task.done"] })
      .expect(200);
    await del(t.app, `/api/webhooks/${webhook.id}`).set("Cookie", anna).expect(204);
    await del(t.app, `/api/webhooks/${webhook.id}`).set("Cookie", anna).expect(404);
    const audit = await t.prisma.auditEvent.findMany({
      where: { kind: { in: ["WEBHOOK_CREATED", "WEBHOOK_CHANGED", "WEBHOOK_DELETED"] } },
      orderBy: { createdAt: "asc" },
    });
    expect(audit.map((entry) => [entry.kind, entry.projectId])).toEqual([
      ["WEBHOOK_CREATED", project],
      ["WEBHOOK_CHANGED", project],
      ["WEBHOOK_DELETED", project],
    ]);
    expect(JSON.stringify(audit)).not.toContain(URL_);
    // Not even its host.
    expect(JSON.stringify(audit)).not.toContain(new URL(URL_).host);
  });
});

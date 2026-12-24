import "reflect-metadata";

import {
  addDays,
  type CreatedApiToken,
  dateInZone,
  type ProjectInfo,
  type TaskDetails,
} from "@hakerl/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { StubWebhookSender, WebhookSender } from "../src/webhooks/webhook-sender.js";
import { createTestApp, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Quick capture from a phone (H3, spec 4.18, plan step 16): a shortcut
// on an iPhone sends what was shared with an access token to POST /api/inbox/tasks, and one task
// appears in the caller's own inbox.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const PASSWORD = "ein-langes-passwort";

let t: TestApp;
let anna: string;
let max: string;
let annaId: string;
let maxId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) =>
    builder.overrideProvider(WebhookSender).useValue(new StubWebhookSender()),
  );
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  maxId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  const admin = await t.login("chef@example.com");
  anna = await t.login("anna@example.com");
  max = await t.login("max@example.com");
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .expect(200);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

/** Makes a token with a session, as the settings page does. */
async function issue(cookie: string, readOnly = false): Promise<string> {
  const response = await post(t.app, "/api/auth/tokens")
    .set("Cookie", cookie)
    .send({ name: "iPhone", readOnly, password: PASSWORD })
    .expect(201);
  return (response.body as CreatedApiToken).token;
}

/** The call of a shortcut: no cookie, no CSRF header, only the token. */
const shortcut = (token: string) =>
  request(t.app.getHttpServer()).post("/api/inbox/tasks").set("Authorization", `Bearer ${token}`);

async function inboxOf(cookie: string): Promise<ProjectInfo> {
  return (await get(t.app, "/api/inbox").set("Cookie", cookie).expect(200)).body as ProjectInfo;
}

describe("POST /api/inbox/tasks (H3)", () => {
  it("needs a sign-in", async () => {
    await post(t.app, "/api/inbox/tasks").send({ text: "Zahnarzt" }).expect(401);
    await shortcut("hk_kein-echtes-token").send({ text: "Zahnarzt" }).expect(401);
  });

  it("puts one task into the caller's own inbox, never into another's", async () => {
    const token = await issue(anna);
    const created = (
      await shortcut(token)
        .send({ title: "Ein Artikel", text: "Lesenswert", url: "https://example.com/a" })
        .expect(201)
    ).body as TaskDetails;
    expect(created).toMatchObject({
      title: "Ein Artikel",
      description: "Lesenswert\n\nhttps://example.com/a",
      projectId: (await inboxOf(anna)).id,
      assignees: [],
      dueDate: null,
      priority: "NONE",
    });
    const tasks = await t.prisma.task.findMany({
      select: { project: { select: { ownerId: true } } },
    });
    expect(tasks).toEqual([{ project: { ownerId: annaId } }]);
    // The inbox of another person is out of reach: the body names no place at all.
    await shortcut(token)
      .send({ text: "Für Max", projectId: (await inboxOf(max)).id })
      .expect(400);
    expect(await t.prisma.task.count({ where: { project: { ownerId: maxId } } })).toBe(0);
  });

  it("works with a session as well, and creates the inbox when there is none", async () => {
    await t.prisma.project.deleteMany({ where: { ownerId: annaId, kind: "INBOX" } });
    const created = (
      await post(t.app, "/api/inbox/tasks").set("Cookie", anna).send({ text: "Notiz" }).expect(201)
    ).body as TaskDetails;
    const inboxes = await t.prisma.project.findMany({
      where: { ownerId: annaId, kind: "INBOX" },
      select: { id: true },
    });
    expect(inboxes).toEqual([{ id: created.projectId }]);
  });

  it("refuses a token that may only read", async () => {
    const token = await issue(anna, true);
    const refused = await shortcut(token).send({ text: "Zahnarzt" }).expect(403);
    expect(refused.body).toMatchObject({ code: "TOKEN_READ_ONLY" });
    expect(await t.prisma.task.count()).toBe(0);
  });

  it("refuses nothing, too much, a wrong address and NUL", async () => {
    const token = await issue(anna);
    for (const body of [
      {},
      { title: "  ", text: "", url: "" },
      { title: "x".repeat(1001) },
      { text: "x".repeat(20_001) },
      { url: "javascript:alert(1)" },
      { url: `https://example.com/${"a".repeat(2000)}` },
      { text: "Zahn\u0000arzt" },
      { text: "Zahnarzt", parse: "ja" },
    ]) {
      await shortcut(token).send(body).expect(400);
    }
    expect(await t.prisma.task.count()).toBe(0);
  });

  it("reads day, time and priority only with „parse“, on the clocks of the user", async () => {
    const zone = "Pacific/Auckland";
    await t.prisma.user.update({ where: { id: annaId }, data: { timezone: zone } });
    const token = await issue(anna);
    const plain = (await shortcut(token).send({ text: "morgen 9 Uhr Zahnarzt !hoch" }).expect(201))
      .body as TaskDetails;
    expect(plain).toMatchObject({
      title: "morgen 9 Uhr Zahnarzt !hoch",
      dueDate: null,
      priority: "NONE",
    });
    const before = dateInZone(new Date(), zone);
    const read = (
      await shortcut(token)
        .send({ text: "morgen 9 Uhr Zahnarzt !hoch #Eingang @Max", parse: true })
        .expect(201)
    ).body as TaskDetails;
    const after = dateInZone(new Date(), zone);
    expect(read.title).toBe("Zahnarzt #Eingang @Max");
    expect(read.priority).toBe("HIGH");
    expect(read.assignees).toEqual([]);
    expect([addDays(before, 1), addDays(after, 1)]).toContain(read.dueDate);
    // Nine o'clock in Auckland, whatever the clocks of the server say.
    const nine = new Intl.DateTimeFormat("de-AT", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(read.dueAt ?? ""));
    expect(nine).toBe("09:00");
  });

  it("cuts a long title and keeps all of it in the description", async () => {
    const token = await issue(anna);
    const long = `${"Wort ".repeat(80)}Ende`;
    const created = (await shortcut(token).send({ text: long }).expect(201)).body as TaskDetails;
    expect(created.title.length).toBeLessThanOrEqual(300);
    expect(created.description).toBe(long);
  });

  it("tells the webhooks of the owner, like any new task", async () => {
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", await t.login("chef@example.com"))
      .send({ enabled: true, internalHosts: [] })
      .expect(200);
    await post(t.app, "/api/webhooks")
      .set("Cookie", anna)
      .send({
        url: "https://hooks.example.com/hakerl/abcd",
        projectId: null,
        events: ["task.created"],
        password: PASSWORD,
      })
      .expect(201);
    const token = await issue(anna);
    const created = (await shortcut(token).send({ text: "Zahnarzt" }).expect(201))
      .body as TaskDetails;
    const deliveries = await t.prisma.webhookDelivery.findMany({
      select: { event: true, taskId: true, actorId: true },
    });
    expect(deliveries).toEqual([{ event: "task.created", taskId: created.id, actorId: annaId }]);
  });
});

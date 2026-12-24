import { API_TOKEN_PREFIX, DATA_EXPORT_FORMAT, type DataExport } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { hashSessionToken, newSessionToken } from "../src/auth/session-cookie.js";
import { runCli } from "../src/cli.commands.js";
import { DataExportService } from "../src/privacy/data-export.service.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The information about a user's data (I6, spec 4.17): GET /api/me/data-export with
// a session, and `pnpm cli user:data-export` on the server. Contents stand only where the user
// can still read the task; nothing of others that the user does not see.

let t: TestApp;
let anna: string;
let fremd: string;
let annaId: string;
let fremdId: string;
const ids = {} as Record<
  "own" | "secret" | "shared" | "ownTask" | "lostTask" | "secretTask",
  string
>;

const text = (response: { text: string }) => response.text;
const parse = (response: { text: string }) => JSON.parse(response.text) as DataExport;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  fremdId = (await t.createUser({ email: "fremd@example.com", name: "Fremde Person" })).id;
  anna = await t.login("anna@example.com");
  fremd = await t.login("fremd@example.com");
  const project = async (cookie: string, name: string) =>
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookie)
        .send({ name, visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
  const task = async (cookie: string, projectId: string, title: string) =>
    (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookie)
        .send({ title })
        .expect(201)
    ).body.id as string;
  ids.own = await project(anna, "Kunden-Onboarding");
  ids.secret = await project(fremd, "Geheimprojekt");
  ids.shared = await project(fremd, "Zeitweise geteilt");
  ids.ownTask = await task(anna, ids.own, "Vertrag prüfen");
  ids.secretTask = await task(fremd, ids.secret, "Gehaltsliste");
  await post(t.app, `/api/tasks/${ids.secretTask}/comments`)
    .set("Cookie", fremd)
    .send({ body: "Nur für mich" })
    .expect(201);

  // Anna's own data.
  await post(t.app, `/api/tasks/${ids.ownTask}/comments`)
    .set("Cookie", anna)
    .send({ body: "Unterschrift fehlt noch" })
    .expect(201);
  await post(t.app, `/api/tasks/${ids.ownTask}/reminders`)
    .set("Cookie", anna)
    .send({ kind: "ABSOLUTE", at: { date: "2030-01-15", time: "09:30" } })
    .expect(201);
  await post(t.app, "/api/my-day").set("Cookie", anna).send({ taskId: ids.ownTask }).expect(200);

  // In a project Anna could edit for a while: a task, a comment and a link of hers.
  await put(t.app, `/api/projects/${ids.shared}/shares`)
    .set("Cookie", fremd)
    .send({ users: [{ userId: annaId, role: "EDIT" }] })
    .expect(200);
  ids.lostTask = await task(anna, ids.shared, "Angebot schreiben");
  await post(t.app, `/api/tasks/${ids.lostTask}/comments`)
    .set("Cookie", anna)
    .send({ body: "Entwurf liegt bei mir" })
    .expect(201);
  await post(t.app, `/api/tasks/${ids.lostTask}/links`)
    .set("Cookie", anna)
    .send({ url: "https://example.com/angebot" })
    .expect(201);
  await put(t.app, `/api/projects/${ids.shared}/shares`)
    .set("Cookie", fremd)
    .send({ users: [] })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

describe("the information about a user's data (I6)", () => {
  it("holds the user's data, as a file to keep", async () => {
    const response = await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200);
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="hakerl-auskunft-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    const data = parse(response);
    expect(data.format).toBe(DATA_EXPORT_FORMAT);
    expect(data.account).toMatchObject({
      id: annaId,
      email: "anna@example.com",
      name: "Anna Kern",
      role: "MEMBER",
      twoFactorSince: null,
    });
    expect(data.sessions.length).toBeGreaterThanOrEqual(1);
    expect(data.projects.map((project) => project.name)).toContain("Kunden-Onboarding");
    expect(data.comments).toContainEqual(
      expect.objectContaining({
        body: "Unterschrift fehlt noch",
        task: {
          id: ids.ownTask,
          title: "Vertrag prüfen",
          project: { id: ids.own, name: "Kunden-Onboarding" },
        },
      }),
    );
    expect(data.reminders).toHaveLength(1);
    expect(data.reminders[0]).toMatchObject({ kind: "ABSOLUTE", task: { id: ids.ownTask } });
    expect(data.myDay).toHaveLength(1);
    expect(data.tasks).toContainEqual(
      expect.objectContaining({ id: ids.ownTask, title: "Vertrag prüfen", done: false }),
    );
    // The history of her tasks names her as the one who made them.
    expect(data.history.some((event) => !event.withheld && event.task.id === ids.ownTask)).toBe(
      true,
    );
    // Her own entries in the audit log: the sign-in at least.
    expect(data.audit.some((entry) => entry.kind === "LOGIN_SUCCEEDED")).toBe(true);
  });

  it("keeps only id and time of what lies in a project the user lost access to", async () => {
    const data = parse(await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200));
    const lostComment = data.comments.find((comment) => comment.withheld);
    expect(lostComment).toEqual({
      id: expect.any(String),
      createdAt: expect.any(String),
      withheld: true,
    });
    expect(data.tasks.find((task) => task.id === ids.lostTask)).toEqual({
      id: ids.lostTask,
      createdAt: expect.any(String),
      withheld: true,
    });
    expect(data.attachments).toEqual([
      { id: expect.any(String), createdAt: expect.any(String), withheld: true },
    ]);
    expect(data.history.filter((event) => event.withheld).length).toBeGreaterThan(0);
    // Nothing of what she does not see: no title, text or name of those projects.
    const all = JSON.stringify(data);
    for (const hidden of [
      "Angebot schreiben",
      "Entwurf liegt bei mir",
      "example.com/angebot",
      "Zeitweise geteilt",
      "Geheimprojekt",
      "Gehaltsliste",
      "Nur für mich",
      ids.secretTask,
      fremdId,
    ]) {
      expect(all).not.toContain(hidden);
    }
  });

  it("names no column of the history in a project the user no longer sees", async () => {
    // While Anna could edit the shared project she moved a card there into a column. Its
    // owner then moved the card into a project Anna may read, and stopped sharing the first.
    await put(t.app, `/api/projects/${ids.shared}/shares`)
      .set("Cookie", fremd)
      .send({ users: [{ userId: annaId, role: "EDIT" }] })
      .expect(200);
    const columns = (
      await post(t.app, `/api/projects/${ids.shared}/columns`)
        .set("Cookie", fremd)
        .send({ name: "Verhandlung Kunde X" })
        .expect(201)
    ).body as { id: string; name: string }[];
    const column = columns.find((entry) => entry.name === "Verhandlung Kunde X")?.id;
    expect(column).toBeDefined();
    const wandering = (
      await post(t.app, `/api/projects/${ids.shared}/tasks`)
        .set("Cookie", anna)
        .send({ title: "Wandert weiter" })
        .expect(201)
    ).body.id as string;
    await patch(t.app, `/api/tasks/${wandering}`)
      .set("Cookie", anna)
      .send({ columnId: column, position: 0 })
      .expect(200);
    const other = (
      await post(t.app, "/api/projects")
        .set("Cookie", fremd)
        .send({ name: "Projekt B", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    await put(t.app, `/api/projects/${other}/shares`)
      .set("Cookie", fremd)
      .send({ users: [{ userId: annaId, role: "READ" }] })
      .expect(200);
    await patch(t.app, `/api/tasks/${wandering}`)
      .set("Cookie", fremd)
      .send({ projectId: other })
      .expect(200);
    await put(t.app, `/api/projects/${ids.shared}/shares`)
      .set("Cookie", fremd)
      .send({ users: [] })
      .expect(200);

    const data = parse(await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200));
    const placed = data.history.find(
      (event) => !event.withheld && event.task.id === wandering && event.kind === "PLACED",
    );
    expect(placed).toMatchObject({ task: { project: { id: other, name: "Projekt B" } } });
    expect(placed && !placed.withheld ? placed.after : undefined).toMatchObject({ column: null });
    const all = JSON.stringify(data);
    for (const hidden of ["Verhandlung Kunde X", "Zeitweise geteilt"]) {
      expect(all).not.toContain(hidden);
    }
    // Her history of the task says the same.
    const page = (
      await get(t.app, `/api/tasks/${wandering}/history`).set("Cookie", anna).expect(200)
    ).body as { entries: { kind: string; after: unknown }[] };
    expect(page.entries.find((entry) => entry.kind === "PLACED")?.after).toEqual(
      placed && !placed.withheld ? placed.after : undefined,
    );
  });

  it("names the Microsoft account and the address for mails, without its key (F2, F6)", async () => {
    const before = parse(await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200));
    expect(before.connections).toEqual({ microsoft: null, mailAddress: null });
    await t.prisma.user.update({
      where: { id: annaId },
      data: {
        microsoftOid: "3f1c0a52-0000-4000-8000-00000000000a",
        microsoftName: "anna@firma.example",
        microsoftLinkedAt: new Date("2026-12-18T09:00:00Z"),
        mailKey: "k3y8x2m4q7ab",
      },
    });
    const response = await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200);
    expect(parse(response).connections).toEqual({
      microsoft: {
        id: "3f1c0a52-0000-4000-8000-00000000000a",
        name: "anna@firma.example",
        linkedAt: "2026-12-18T09:00:00.000Z",
      },
      mailAddress: { keyHint: "q7ab" },
    });
    expect(text(response)).not.toContain("k3y8x2m4q7ab");
  });

  it("holds no secrets", async () => {
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    await t.prisma.apiToken.create({
      data: {
        userId: annaId,
        name: "Skript",
        tokenHash: hashSessionToken(secret),
        hint: secret.slice(-4),
        readOnly: true,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const response = await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200);
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id: annaId } });
    const sessions = await t.prisma.session.findMany({ where: { userId: annaId } });
    expect(text(response)).not.toContain(user.passwordHash);
    expect(text(response)).not.toContain("passwordHash");
    expect(text(response)).not.toContain(hashSessionToken(secret));
    for (const session of sessions) expect(text(response)).not.toContain(session.tokenHash);
    expect(parse(response).apiTokens).toEqual([
      expect.objectContaining({ name: "Skript", hint: secret.slice(-4), readOnly: true }),
    ]);
  });

  it("is recorded in the audit log", async () => {
    await get(t.app, "/api/me/data-export").set("Cookie", anna).expect(200);
    const entries = await t.prisma.auditEvent.findMany({ where: { kind: "DATA_EXPORTED" } });
    expect(entries).toEqual([
      expect.objectContaining({ actorId: annaId, targetUserId: annaId, details: { via: "app" } }),
    ]);
  });

  it("needs a session: no access token, no sign-in", async () => {
    await get(t.app, "/api/me/data-export").expect(401);
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    await t.prisma.apiToken.create({
      data: {
        userId: annaId,
        name: "Skript",
        tokenHash: hashSessionToken(secret),
        hint: secret.slice(-4),
        readOnly: false,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const response = await get(t.app, "/api/me/data-export").set(
      "Authorization",
      `Bearer ${secret}`,
    );
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    // Somebody else gets their own data, never Anna's.
    const other = parse(await get(t.app, "/api/me/data-export").set("Cookie", fremd).expect(200));
    expect(other.account.id).toBe(fremdId);
    expect(JSON.stringify(other)).not.toContain("Unterschrift fehlt noch");
    expect(JSON.stringify(other)).not.toContain("Kunden-Onboarding");
  });

  it("is written by the command for an account, also a blocked one", async () => {
    await t.prisma.user.update({ where: { id: annaId }, data: { disabledAt: new Date() } });
    const out: string[] = [];
    const err: string[] = [];
    const io = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
    const services = {
      users: { create: () => Promise.reject(new Error("unused")) },
      twoFactor: { resetByEmail: () => Promise.resolve(null) },
      mailTest: { send: () => Promise.resolve() },
      dataExport: t.app.get(DataExportService),
    };
    expect(await runCli(["user:data-export", "--email", "ANNA@example.com"], services, io)).toBe(0);
    const data = JSON.parse(out.join("\n")) as DataExport;
    expect(data.account).toMatchObject({ id: annaId, disabledAt: expect.any(String) });
    expect(err).toEqual([]);
    const entries = await t.prisma.auditEvent.findMany({ where: { kind: "DATA_EXPORTED" } });
    expect(entries).toEqual([
      expect.objectContaining({ actorId: null, targetUserId: annaId, details: { via: "cli" } }),
    ]);

    out.length = 0;
    expect(await runCli(["user:data-export", "--email", "niemand@example.com"], services, io)).toBe(
      1,
    );
    expect(out).toEqual([]);
    expect(err).toEqual(["Kein Konto mit der Adresse niemand@example.com."]);
  });
});

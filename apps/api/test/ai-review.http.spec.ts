import { dateInZone, zonedTimeToInstant } from "@hakerl/shared";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient, AiClientError } from "../src/ai/ai-client.js";
import { AI_TIMEOUTS_MS } from "../src/ai/ai-functions.service.js";
import { asText, FakeAiClient, refusalOf } from "./ai-model.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// What the review of phase 7 found on the server (decisions, "KI: Befunde aus
// dem Review der Phase 7"). Every test here failed before its fix.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const SUMMARY = JSON.stringify({ kurzfassung: "Kurz.", offenePunkte: [] });

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;
let reader: string;
let adminId: string;
let memberId: string;
let readerId: string;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  model.answerWith(SUMMARY);
  adminId = (await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" }))
    .id;
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  readerId = (await t.createUser({ email: "lea@example.com", name: "Lea Winter" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  reader = await t.login("lea@example.com");
  await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
  await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);
  const project = await post(t.app, "/api/projects")
    .set("Cookie", member)
    .send({ name: "Personal", visibility: "PRIVATE" })
    .expect(201);
  projectId = (project.body as { id: string }).id;
  const task = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", member)
    .send({ title: "Gehälter prüfen", description: "Vertraulich." })
    .expect(201);
  taskId = (task.body as { id: string }).id;
});

afterEach(() => {
  AI_TIMEOUTS_MS.SUMMARY = 60_000;
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const settings = (body: object) =>
  put(t.app, "/api/ai/settings").set("Cookie", admin).send(body).expect(200);
const summarize = (cookie: string, id = taskId) =>
  asText(post(t.app, `/api/ai/tasks/${id}/summary`).set("Cookie", cookie));
const calls = () => t.prisma.aiCall.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const lastInput = () => model.requests.at(-1)?.input ?? "";

describe("the gate under load", () => {
  it("answers a burst of calls with 200 and 429, never by running out of connections", async () => {
    await settings({ perMinuteLimit: 2 });
    const started = Date.now();
    const burst = await Promise.all(Array.from({ length: 12 }, () => summarize(member)));
    const others = await get(t.app, "/api/ai/status").set("Cookie", reader).expect(200);
    expect(burst.map((response) => response.status).sort()).toEqual([
      200,
      200,
      ...Array.from({ length: 10 }, () => 429),
    ]);
    expect(others.body).toMatchObject({ available: true });
    expect(await calls()).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(4000);
  }, 30_000);
});

describe("the limit of characters per call", () => {
  beforeEach(async () => {
    await settings({ maxInputChars: 500 });
  });

  it("counts the text as it is sent: escapes included", async () => {
    await patch(t.app, `/api/tasks/${taskId}`)
      .set("Cookie", member)
      .send({ description: "<".repeat(500) })
      .expect(200);
    await summarize(member).expect(200);
    expect(lastInput().length).toBeLessThanOrEqual(500);
    // Still one block of data, and still with as much of the text as has room.
    expect(lastInput()).toMatch(/^<daten>\n[\s\S]*\n<\/daten>$/);
    expect(lastInput()).toContain("Gehälter prüfen");
    expect(lastInput()).toContain("\\u003c\\u003c");
  });

  it("counts what stands around the texts: many short comments do not get past it", async () => {
    await t.prisma.comment.createMany({
      data: Array.from({ length: 60 }, (_, index) => ({
        taskId,
        authorId: memberId,
        body: `ok ${index}`,
        createdAt: new Date(Date.UTC(2026, 10, 1, 8, index)),
      })),
    });
    await summarize(member).expect(200);
    expect(lastInput().length).toBeLessThanOrEqual(500);
    // The newest comments are the ones that stay.
    expect(lastInput()).toContain('"ok 59"');
    expect(lastInput()).not.toContain('"ok 0"');
  });

  it("holds for a day plan with many short titles", async () => {
    const column = await t.prisma.column.findFirstOrThrow({ where: { projectId } });
    await t.prisma.task.createMany({
      data: Array.from({ length: 49 }, (_, index) => ({
        projectId,
        columnId: column.id,
        creatorId: memberId,
        title: `A${String(index).padStart(2, "0")}`,
        position: index + 1,
        dueDate: new Date(Date.UTC(2020, 0, 1 + index)),
      })),
    });
    model.answerWith(
      JSON.stringify({ begruessung: "", reihenfolge: [{ aufgabe: 1, begruendung: "Zuerst." }] }),
    );
    const response = await asText(post(t.app, "/api/ai/day-plan").set("Cookie", member)).expect(
      200,
    );
    expect(lastInput().length).toBeLessThanOrEqual(500);
    // The first tasks are the ones the model gets; a number it was given comes back.
    expect(lastInput()).toContain('"A00"');
    expect(response.body as string).toContain('"reason":"Zuerst."');
  });

  it("holds for working a task out and for a project draft", async () => {
    await t.prisma.subtask.createMany({
      data: Array.from({ length: 30 }, (_, index) => ({
        taskId,
        title: `S${index}`,
        position: index,
      })),
    });
    model.answerWith(
      JSON.stringify({
        zusammenfassung: "",
        schritte: [],
        voraussetzungen: [],
        risiken: [],
        rueckfallplan: "",
        aufwand: "",
      }),
    );
    await asText(post(t.app, `/api/ai/tasks/${taskId}/elaborate`).set("Cookie", member)).expect(
      200,
    );
    expect(lastInput().length).toBeLessThanOrEqual(500);

    model.answerWith(
      JSON.stringify({
        name: "Projekt",
        spalten: ["Offen", "Erledigt"],
        aufgaben: [],
        meilensteine: [],
      }),
    );
    await asText(
      post(t.app, "/api/ai/project")
        .set("Cookie", member)
        .send({ description: `${"<Umzug> ".repeat(120)}Ende` }),
    ).expect(200);
    expect(lastInput().length).toBeLessThanOrEqual(500);
    expect(lastInput()).toContain("\\u003cUmzug>");
  });
});

describe("the budget", () => {
  it("tells the admins when a lower budget makes the month reached", async () => {
    await t.prisma.aiCall.create({
      data: {
        userId: memberId,
        function: "SUMMARY",
        model: "claude-haiku-5-5",
        inputTokens: 1000,
        outputTokens: 500,
        costUsd: 12,
        outcome: "OK",
      },
    });
    const second = await t.createUser({
      email: "chef@example.com",
      name: "Zweiter Admin",
      role: "ADMIN",
    });
    const told = async (userId: string) =>
      (
        await t.prisma.notification.findMany({
          where: { userId, type: { in: ["AI_BUDGET_WARNING", "AI_BUDGET_REACHED"] } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
      ).map((entry) => entry.type);
    // 12 $ of 20 $: nobody is told.
    await settings({ dailyLimit: 30 });
    expect(await told(second.id)).toEqual([]);
    // 12 $ of 14 $ is past 80 %; 12 $ of 10 $ is reached. Once each.
    await settings({ monthlyBudgetUsd: 14 });
    expect(await told(second.id)).toEqual(["AI_BUDGET_WARNING"]);
    await settings({ monthlyBudgetUsd: 10 });
    await settings({ monthlyBudgetUsd: 9 });
    expect(await told(second.id)).toEqual(["AI_BUDGET_WARNING", "AI_BUDGET_REACHED"]);
    expect(await told(adminId)).toEqual(["AI_BUDGET_WARNING", "AI_BUDGET_REACHED"]);
    expect(await told(memberId)).toEqual([]);
  });

  it("counts what a call wrote before it was cut off", async () => {
    // Like the API: the output count comes with the end of the answer, which never arrives.
    const cutOff = (request: Parameters<AiClient["complete"]>[0]) =>
      new Promise<never>((_resolve, reject) => {
        request.onUsage({ input: 1000, output: 1 });
        request.onDelta("x".repeat(4000));
        request.signal.addEventListener("abort", () => {
          reject(new AiClientError("ABORTED", "ended"));
        });
      });
    AI_TIMEOUTS_MS.SUMMARY = 80;
    model.answer = cutOff;
    await summarize(member).expect(200);
    const [call] = await calls();
    expect(call).toMatchObject({ outcome: "TIMEOUT", inputTokens: 1000 });
    // About a token per three or four characters: an estimate, but not nothing.
    expect(call?.outputTokens).toBeGreaterThanOrEqual(1000);
    // Haiku: 1000 in at 0.10 $ and at least 1000 out at 0.50 $ per million.
    expect(Number(call?.costUsd)).toBeGreaterThanOrEqual(0.0006);

    // A count the model did report is kept when it is the higher one.
    model.answer = (request) =>
      new Promise<never>((_resolve, reject) => {
        request.onUsage({ input: 1000, output: 5000 });
        request.onDelta("kurz");
        request.signal.addEventListener("abort", () => {
          reject(new AiClientError("ABORTED", "ended"));
        });
      });
    await summarize(member).expect(200);
    expect((await calls())[1]).toMatchObject({ outcome: "TIMEOUT", outputTokens: 5000 });
  });
});

describe("the daily limit", () => {
  /** A zone where it is this hour of the day right now. */
  const zoneAtHour = (wanted: (hour: number) => boolean): string => {
    const zones = [
      "Pacific/Pago_Pago",
      "Pacific/Honolulu",
      "America/Anchorage",
      "America/Los_Angeles",
      "America/Denver",
      "America/Chicago",
      "America/New_York",
      "America/Halifax",
      "America/Sao_Paulo",
      "America/Noronha",
      "Atlantic/Azores",
      "UTC",
      "Europe/Vienna",
      "Europe/Athens",
      "Europe/Moscow",
      "Asia/Dubai",
      "Asia/Karachi",
      "Asia/Dhaka",
      "Asia/Bangkok",
      "Asia/Shanghai",
      "Asia/Tokyo",
      "Australia/Brisbane",
      "Pacific/Noumea",
      "Pacific/Fiji",
      "Pacific/Tongatapu",
      "Pacific/Kiritimati",
    ];
    const now = new Date();
    const hourIn = (zone: string) =>
      Math.floor(
        (now.getTime() - zonedTimeToInstant(dateInZone(now, zone), "00:00", zone).getTime()) /
          3_600_000,
      );
    const found = zones.find((zone) => wanted(hourIn(zone)));
    if (!found) throw new Error("no zone for this hour");
    return found;
  };

  it("cannot be started anew by moving the own clock to a zone where a new day has begun", async () => {
    await settings({ dailyLimit: 2 });
    // The user lives where it is day now, and has used both calls: two hours and 61 minutes ago.
    await t.prisma.user.update({
      where: { id: memberId },
      data: { timezone: zoneAtHour((hour) => hour >= 6 && hour <= 20) },
    });
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await t.prisma.aiCall.createMany({
      data: [120, 61].map((minutes) => ({
        userId: memberId,
        function: "SUMMARY" as const,
        model: "claude-haiku-5-5",
        inputTokens: 1,
        outputTokens: 1,
        costUsd: 0,
        outcome: "OK" as const,
        createdAt: ago(minutes),
      })),
    });
    const status = async () =>
      (await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body as {
        blockedBy: string | null;
        remainingToday: number;
      };
    expect(await status()).toMatchObject({ blockedBy: "DAILY_LIMIT", remainingToday: 0 });

    // Somewhere midnight was less than an hour ago: there, "today" has no calls yet.
    await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ timezone: zoneAtHour((hour) => hour === 0) })
      .expect(200);
    expect(await status()).toMatchObject({ blockedBy: "DAILY_LIMIT", remainingToday: 0 });
    expect(refusalOf(await summarize(member).expect(429)).code).toBe("AI_DAILY_LIMIT");
    expect(model.requests).toEqual([]);

    // Somebody who did not touch their clock keeps the day of their zone.
    await t.prisma.user.update({
      where: { id: readerId },
      data: { timezone: zoneAtHour((hour) => hour === 0) },
    });
    await t.prisma.aiCall.updateMany({ where: { userId: memberId }, data: { userId: readerId } });
    const theirs = (await get(t.app, "/api/ai/status").set("Cookie", reader).expect(200)).body as {
      remainingToday: number;
    };
    expect(theirs.remainingToday).toBe(2);
  });
});

describe("the AI switch of a project", () => {
  it("goes along into a copy: what was switched off stays off", async () => {
    await put(t.app, `/api/projects/${projectId}/shares`)
      .set("Cookie", member)
      .send({ users: [{ userId: readerId, role: "READ" }] })
      .expect(200);
    await put(t.app, `/api/projects/${projectId}/ai`)
      .set("Cookie", member)
      .send({ enabled: false })
      .expect(200);
    for (const [cookie, body] of [
      [member, { name: "Kopie des Besitzers", people: true }],
      [reader, { name: "Kopie der Leserin" }],
    ] as const) {
      const copy = await post(t.app, `/api/projects/${projectId}/copy`)
        .set("Cookie", cookie)
        .send(body)
        .expect(201);
      const copyId = (copy.body as { id: string }).id;
      const ai = await get(t.app, `/api/projects/${copyId}/ai`).set("Cookie", cookie).expect(200);
      expect(ai.body).toMatchObject({ enabled: false });
      const copied = await t.prisma.task.findFirstOrThrow({ where: { projectId: copyId } });
      const refused = await summarize(cookie, copied.id).expect(403);
      expect(refusalOf(refused).code).toBe("AI_PROJECT_OFF");
    }
    expect(model.requests).toEqual([]);
    // A project with the AI on is copied with the AI on.
    await put(t.app, `/api/projects/${projectId}/ai`)
      .set("Cookie", member)
      .send({ enabled: true })
      .expect(200);
    const open = await post(t.app, `/api/projects/${projectId}/copy`)
      .set("Cookie", member)
      .send({ name: "Offene Kopie" })
      .expect(201);
    const ai = await get(t.app, `/api/projects/${(open.body as { id: string }).id}/ai`)
      .set("Cookie", member)
      .expect(200);
    expect(ai.body).toMatchObject({ enabled: true });
  });
});

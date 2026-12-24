import type { AiCheck, AiSettingsInfo, AiStatus } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient, AiClientError } from "../src/ai/ai-client.js";
import { FakeAiClient } from "./ai-model.js";
import { createTestApp, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// "Verbindung prüfen" for the AI (I12): one smallest call per model in use and one search,
// also while the AI is off; the cost counts to the budget, not to the daily limit. A stand-in
// answers; no test calls Anthropic.

const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const SONNET = "claude-sonnet-5-5";
const HAIKU = "claude-haiku-5-5";

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = "test-geheimnis-0123456789abcdef0123456789abcdef";
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  model.answerWith('{"ok": true}');
  // A new person per test: the limit of checks goes by person.
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" });
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const check = (cookie = admin) => post(t.app, "/api/ai/settings/check").set("Cookie", cookie);
const checked = async () => (await check().expect(200)).body as AiCheck;
const storeKey = () =>
  put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
const settings = (body: object) =>
  put(t.app, "/api/ai/settings").set("Cookie", admin).send(body).expect(200);

describe("checking the AI (I12)", () => {
  it("asks every model in use once, also while the AI is off", async () => {
    await storeKey();
    expect(await checked()).toEqual({
      models: [
        { model: HAIKU, state: "OK" },
        { model: SONNET, state: "OK" },
      ],
      webSearch: null,
      // 1000 tokens in and 500 out each: 0.35 and 7 thousandths of a dollar.
      costUsd: expect.closeTo(0.00735, 8) as number,
    });
    expect(model.requests.map((request) => request.model).sort()).toEqual([HAIKU, SONNET]);
    for (const request of model.requests) {
      expect(request).toMatchObject({ fn: "CHECK", apiKey: KEY, input: "Test" });
      expect(request.webSearch).toBeUndefined();
    }
  });

  it("tries the web search only where it is allowed, on the allowed sites", async () => {
    await storeKey();
    await settings({ webSearch: { allowed: true, domains: ["example.com"] } });
    const plain = model.answer;
    model.answer = async (request) => {
      const answer = await plain(request);
      if (request.webSearch) request.onUsage({ input: 1000, output: 500, searches: 1 });
      return answer;
    };
    const result = await checked();
    expect(result.webSearch).toBe("OK");
    // One search costs a cent on top.
    expect(result.costUsd).toBeCloseTo(0.00735 + 0.007 + 0.01, 8);
    expect(model.requests.filter((request) => request.webSearch)).toMatchObject([
      { model: SONNET, webSearch: { maxSearches: 1, domains: ["example.com"] } },
    ]);
  });

  it("names the reason per model, and goes on with the others", async () => {
    await storeKey();
    const plain = model.answer;
    model.answer = (request) =>
      request.model === SONNET
        ? Promise.reject(new AiClientError("REJECTED", "status 404"))
        : plain(request);
    expect((await checked()).models).toEqual([
      { model: HAIKU, state: "OK" },
      { model: SONNET, state: "REJECTED" },
    ]);
    for (const [failure, state] of [
      ["KEY_INVALID", "KEY_INVALID"],
      ["UNAVAILABLE", "UNAVAILABLE"],
      ["ABORTED", "TIMEOUT"],
    ] as const) {
      model.answer = () => Promise.reject(new AiClientError(failure, "nein"));
      expect((await checked()).models.map((entry) => entry.state)).toEqual([state, state]);
    }
  });

  it("counts to the budget and the usage, but takes no call of the day", async () => {
    await storeKey();
    await settings({ enabled: true, perMinuteLimit: 1 });
    await checked();
    const info = (await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200))
      .body as AiSettingsInfo;
    expect(info.spentUsd).toBeCloseTo(0.00735, 6);
    const status = (await get(t.app, "/api/ai/status").set("Cookie", admin).expect(200))
      .body as AiStatus;
    expect(status.remainingToday).toBe(info.dailyLimit);
    const usage = await get(t.app, "/api/ai/usage").set("Cookie", admin).expect(200);
    expect(usage.body).toMatchObject({ functions: [{ function: "CHECK", calls: 2 }] });
  });

  it("needs a key and room in the budget", async () => {
    expect((await check().expect(409)).body).toMatchObject({ code: "AI_KEY_MISSING" });
    await storeKey();
    await settings({ monthlyBudgetUsd: 0 });
    expect((await check().expect(409)).body).toMatchObject({ code: "AI_BUDGET_REACHED" });
    expect(model.requests).toEqual([]);
  });

  it("is for admins only and limited per minute", async () => {
    await storeKey();
    await check(member).expect(403);
    await post(t.app, "/api/ai/settings/check").expect(401);
    for (let i = 0; i < 5; i += 1) await check().expect(200);
    expect((await check().expect(429)).body).toMatchObject({ code: "CHECK_RATE_LIMITED" });
  });

  it("is written to the audit log without the key", async () => {
    await storeKey();
    await checked();
    model.answer = () => Promise.reject(new AiClientError("KEY_INVALID", "nein"));
    const failed = await check().expect(200);
    expect(JSON.stringify(failed.body)).not.toContain(KEY);
    const entries = await t.prisma.auditEvent.findMany({
      where: { kind: "CONNECTION_CHECKED" },
      orderBy: { createdAt: "asc" },
    });
    expect(entries.map((entry) => entry.details)).toEqual([
      { area: "ai", ok: true },
      { area: "ai", ok: false },
    ]);
  });
});

import { AI_USAGE_PAGE, type AiCallPage, type AiUsage } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../src/ai/ai-client.js";
import { budgetMonth } from "../src/ai/ai-settings.service.js";
import { asText, FakeAiClient } from "./ai-model.js";
import { createTestApp, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The usage of the AI (K7, spec 6.2): tokens and cost per call, per person and per
// month, for admins. Read from the log of calls, which never holds content.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;
let adminId: string;
let memberId: string;
let strangerId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  adminId = (await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" }))
    .id;
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  strangerId = (await t.createUser({ email: "fremd@example.com", name: "Fremde Person" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

interface Row {
  at: string;
  userId: string | null;
  fn?: "ELABORATE" | "PROJECT" | "SUMMARY" | "DAY_PLAN";
  input?: number;
  output?: number;
  cost?: number;
  outcome?: "OK" | "CANCELLED" | "INVALID" | "REFUSED" | "TIMEOUT" | "ERROR";
}
const log = (rows: Row[]) =>
  t.prisma.aiCall.createMany({
    data: rows.map((row) => ({
      userId: row.userId,
      function: row.fn ?? "SUMMARY",
      model: row.fn === "ELABORATE" ? "claude-sonnet-5-5" : "claude-haiku-5-5",
      inputTokens: row.input ?? 1000,
      outputTokens: row.output ?? 500,
      costUsd: row.cost ?? 0.00035,
      outcome: row.outcome ?? "OK",
      createdAt: new Date(row.at),
    })),
  });
const usage = async (query = "") =>
  (await get(t.app, `/api/ai/usage${query}`).set("Cookie", admin).expect(200)).body as AiUsage;
const calls = async (query = "") =>
  (await get(t.app, `/api/ai/usage/calls${query}`).set("Cookie", admin).expect(200))
    .body as AiCallPage;

describe("the usage of a month (K7)", () => {
  it("sums calls, tokens and cost in all, per person and per function", async () => {
    await log([
      { at: "2026-11-03T09:00:00Z", userId: memberId },
      {
        at: "2026-11-04T09:00:00Z",
        userId: memberId,
        fn: "ELABORATE",
        input: 2000,
        output: 1000,
        cost: 0.014,
      },
      // A call that failed counts as well: it was paid for.
      {
        at: "2026-11-05T09:00:00Z",
        userId: strangerId,
        fn: "DAY_PLAN",
        input: 800,
        output: 0,
        cost: 0.00008,
        outcome: "TIMEOUT",
      },
      { at: "2026-11-06T09:00:00Z", userId: null, cost: 0.001 },
      // Another month: not in these sums.
      { at: "2026-10-20T09:00:00Z", userId: memberId, cost: 5 },
    ]);
    const november = await usage("?month=2026-11");
    expect(november.month).toBe("2026-11");
    expect(november.total).toEqual({
      calls: 4,
      inputTokens: 4800,
      outputTokens: 2000,
      webSearches: 0,
      costUsd: 0.01543,
    });
    // The highest cost first; an account that is gone keeps its cost, without a name.
    expect(november.users).toEqual([
      {
        user: { id: memberId, name: "Max Steiner", initials: expect.any(String) as string },
        calls: 2,
        inputTokens: 3000,
        outputTokens: 1500,
        webSearches: 0,
        costUsd: 0.01435,
      },
      {
        user: null,
        calls: 1,
        inputTokens: 1000,
        outputTokens: 500,
        webSearches: 0,
        costUsd: 0.001,
      },
      {
        user: { id: strangerId, name: "Fremde Person", initials: expect.any(String) as string },
        calls: 1,
        inputTokens: 800,
        outputTokens: 0,
        webSearches: 0,
        costUsd: 0.00008,
      },
    ]);
    expect(november.functions).toEqual([
      {
        function: "ELABORATE",
        calls: 1,
        inputTokens: 2000,
        outputTokens: 1000,
        webSearches: 0,
        costUsd: 0.014,
      },
      {
        function: "SUMMARY",
        calls: 2,
        inputTokens: 2000,
        outputTokens: 1000,
        webSearches: 0,
        costUsd: 0.00135,
      },
      {
        function: "DAY_PLAN",
        calls: 1,
        inputTokens: 800,
        outputTokens: 0,
        webSearches: 0,
        costUsd: 0.00008,
      },
    ]);
    expect((await usage("?month=2026-10")).total).toMatchObject({ calls: 1, costUsd: 5 });
  });

  it("counts a month as the budget does: a calendar month in UTC", async () => {
    await log([
      { at: "2026-10-31T23:59:59.999Z", userId: memberId, cost: 1 },
      { at: "2026-11-01T00:00:00.000Z", userId: memberId, cost: 2 },
      { at: "2026-11-30T23:59:59.999Z", userId: memberId, cost: 4 },
      { at: "2026-12-01T00:00:00.000Z", userId: memberId, cost: 8 },
    ]);
    expect((await usage("?month=2026-10")).total.costUsd).toBe(1);
    expect((await usage("?month=2026-11")).total.costUsd).toBe(6);
    expect((await usage("?month=2026-12")).total.costUsd).toBe(8);
    // December into January.
    await log([{ at: "2027-01-01T00:00:00.000Z", userId: memberId, cost: 16 }]);
    expect((await usage("?month=2026-12")).total.costUsd).toBe(8);
  });

  it("offers the months from the first call to the running one, newest first", async () => {
    const current = budgetMonth(new Date());
    // Nothing yet: the running month, empty.
    expect(await usage()).toEqual({
      month: current,
      months: [current],
      total: { calls: 0, inputTokens: 0, outputTokens: 0, webSearches: 0, costUsd: 0 },
      users: [],
      functions: [],
    });
    const twoBack = new Date();
    twoBack.setUTCDate(1);
    twoBack.setUTCMonth(twoBack.getUTCMonth() - 2);
    await log([{ at: twoBack.toISOString(), userId: memberId }]);
    const { months } = await usage();
    expect(months).toHaveLength(3);
    expect(months[0]).toBe(current);
    expect(months[2]).toBe(budgetMonth(twoBack));
  });

  it("shows a real call with the tokens the model reported and the price of the settings", async () => {
    await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
    await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);
    const project = await post(t.app, "/api/projects")
      .set("Cookie", member)
      .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201);
    const task = await post(t.app, `/api/projects/${(project.body as { id: string }).id}/tasks`)
      .set("Cookie", member)
      .send({ title: "Router tauschen", description: "STRENG GEHEIMER TEXT" })
      .expect(201);
    model.answerWith(JSON.stringify({ kurzfassung: "GEHEIME ANTWORT", offenePunkte: [] }));
    await asText(
      post(t.app, `/api/ai/tasks/${(task.body as { id: string }).id}/summary`).set(
        "Cookie",
        member,
      ),
    ).expect(200);

    const month = await usage();
    // 1000 tokens in at 0.10 $ and 500 out at 0.50 $ per million.
    expect(month.total).toEqual({
      calls: 1,
      inputTokens: 1000,
      outputTokens: 500,
      webSearches: 0,
      costUsd: 0.00035,
    });
    const page = await calls();
    expect(page.calls).toEqual([
      {
        id: expect.any(String) as string,
        at: expect.any(String) as string,
        user: { id: memberId, name: "Max Steiner", initials: expect.any(String) as string },
        function: "SUMMARY",
        model: "claude-haiku-5-5",
        inputTokens: 1000,
        outputTokens: 500,
        webSearches: 0,
        costUsd: 0.00035,
        outcome: "OK",
      },
    ]);
    // Neither the text of the task nor the answer is anywhere in the usage.
    const everything = JSON.stringify([month, page]);
    expect(everything).not.toContain("GEHEIM");
    expect(everything).not.toContain(KEY);
  });
});

describe("the log of calls (K7)", () => {
  it("lists the calls of a month newest first, a page at a time", async () => {
    await log(
      Array.from({ length: AI_USAGE_PAGE + 7 }, (_, index) => ({
        at: new Date(Date.UTC(2026, 10, 1, 8, index)).toISOString(),
        userId: index % 2 === 0 ? memberId : null,
        input: index,
      })),
    );
    await log([{ at: "2026-10-31T12:00:00Z", userId: memberId, input: 9999 }]);

    const first = await calls("?month=2026-11");
    expect(first.calls).toHaveLength(AI_USAGE_PAGE);
    expect(first.calls[0]).toMatchObject({
      inputTokens: AI_USAGE_PAGE + 6,
      at: "2026-11-01T08:56:00.000Z",
    });
    expect(first.calls[1]?.user).toBeNull();
    expect(first.next).toBe(first.calls.at(-1)?.id);

    const second = await calls(`?month=2026-11&before=${first.next}`);
    expect(second.calls.map((call) => call.inputTokens)).toEqual([6, 5, 4, 3, 2, 1, 0]);
    expect(second.next).toBeNull();
    // Nothing twice, nothing of another month.
    const ids = [...first.calls, ...second.calls].map((call) => call.id);
    expect(new Set(ids).size).toBe(AI_USAGE_PAGE + 7);
    expect((await calls("?month=2026-10")).calls.map((call) => call.inputTokens)).toEqual([9999]);
    expect((await calls("?month=2025-01")).calls).toEqual([]);
  });

  it("is for admins only, and takes a month and an id in their form only", async () => {
    await log([{ at: new Date().toISOString(), userId: adminId }]);
    for (const path of ["/api/ai/usage", "/api/ai/usage/calls"]) {
      await get(t.app, path).expect(401);
      const refused = await get(t.app, path).set("Cookie", member).expect(403);
      expect(JSON.stringify(refused.body)).not.toContain("Anna Kern");
      for (const month of ["2026-13", "2026-1", "november", "2026-11-01", ""]) {
        await get(t.app, `${path}?month=${month}`).set("Cookie", admin).expect(400);
      }
    }
    await get(t.app, "/api/ai/usage/calls?before=keine-id").set("Cookie", admin).expect(400);
    // An id that names no call ends the list instead of failing.
    const unknown = await calls("?before=018f0000-0000-7000-8000-00000000dead");
    expect(unknown).toEqual({ calls: [], next: null });
  });
});

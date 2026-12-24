import type { AiElaborationResult } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient, AiClientError, type AiCompletionRequest } from "../src/ai/ai-client.js";
import { WEB_RULE } from "../src/ai/prompts/rules.js";
import { asText, dataOf, FakeAiClient, refusalOf, streamEvents } from "./ai-model.js";
import { createTestApp, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// K10: "Aufgabe ausarbeiten" may look things up in the web when the admin allows it and the
// user asks for it. The searches count against the budget, the names of customer and project
// stay here, and only addresses that were really found come back as sources.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const PLAN = {
  zusammenfassung: "Der Umzug gelingt mit einer Sicherung.",
  schritte: [{ titel: "Sicherung anlegen", hinweis: "Laut Hersteller vor dem Umzug." }],
  voraussetzungen: [],
  risiken: [],
  rueckfallplan: "",
  aufwand: "etwa zwei Stunden",
};
const GUIDE = { title: "Umzug  des\nControllers", url: "https://help.example.com/umzug" };

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;
let stranger: string;
let taskId: string;

/** Answers after `searches` searches that found these pages. */
const answerWith = (quellen: string[], searches = 2, found = [GUIDE]) => {
  model.answer = (request: AiCompletionRequest) => {
    request.onUsage({ input: 1000, output: 0 });
    for (let count = 1; count <= searches; count += 1) {
      request.onSearch?.(`Suche ${String(count)}`);
      request.onUsage({ input: 1000 * (count + 1), output: 10, searches: count });
    }
    const text = JSON.stringify({ ...PLAN, quellen });
    request.onDelta(text);
    request.onUsage({ input: 5000, output: 500, searches });
    return Promise.resolve({ text, stop: "end", found });
  };
};

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

const settings = (body: object) =>
  put(t.app, "/api/ai/settings").set("Cookie", admin).send(body).expect(200);

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" });
  await t.createUser({ email: "fremd@example.com", name: "Fremde Person" });
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  stranger = await t.login("fremd@example.com");
  await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
  await settings({ enabled: true, webSearch: { allowed: true } });
  const customer = await t.prisma.customer.create({
    data: { code: "LICHT", name: "Bäckerei Lichtblau" },
  });
  const projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", member)
      .send({ name: "Umbau Lichtblau", visibility: "PRIVATE", customerId: customer.id })
      .expect(201)
  ).body.id as string;
  taskId = (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", member)
      .send({ title: "WLAN-Controller umziehen" })
      .expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const elaborate = (cookie: string | null, body?: object) => {
  const request = post(t.app, `/api/ai/tasks/${taskId}/elaborate`);
  if (cookie) void request.set("Cookie", cookie);
  return asText(body ? request.send(body) : request);
};
const lastCall = () => t.prisma.aiCall.findFirstOrThrow({ orderBy: { createdAt: "desc" } });

describe("Websuche beim Ausarbeiten (K10)", () => {
  it("is only for people who may change the task", async () => {
    answerWith([]);
    await elaborate(null, { web: true }).expect(401);
    await elaborate(stranger, { web: true }).expect(404);
    expect(model.requests).toHaveLength(0);
  });

  it("does not search unless the user asks for it", async () => {
    model.answerWith(JSON.stringify(PLAN));
    const response = await elaborate(member).expect(200);
    const [request] = model.requests;
    expect(request?.webSearch).toBeUndefined();
    expect(request?.system).not.toContain("web_search");
    expect(JSON.stringify(request?.jsonSchema)).not.toContain("quellen");
    expect(dataOf(request?.input ?? "")).toMatchObject({ kunde: "Bäckerei Lichtblau" });
    const last = streamEvents<AiElaborationResult>(response).at(-1);
    expect(last).toMatchObject({ type: "result", result: PLAN });
    expect(last).not.toHaveProperty("found");
    expect(await lastCall()).toMatchObject({ webSearches: 0 });
  });

  it("searches within the limits of the admin, tells the words and names its sources", async () => {
    await settings({ webSearch: { maxSearches: 4, domains: ["help.example.com"] } });
    answerWith([GUIDE.url]);
    const response = await elaborate(member, { web: true }).expect(200);
    const [request] = model.requests;
    expect(request?.webSearch).toEqual({ maxSearches: 4, domains: ["help.example.com"] });
    expect(request?.system).toContain(WEB_RULE);
    const events = streamEvents<AiElaborationResult>(response);
    expect(events.slice(0, 2)).toEqual([
      { type: "search", query: "Suche 1" },
      { type: "search", query: "Suche 2" },
    ]);
    const last = events.at(-1);
    expect(last).toEqual({
      type: "result",
      result: { ...PLAN, quellen: [{ title: "Umzug des Controllers", url: GUIDE.url }] },
      remainingToday: 29,
    });
  });

  it("does not tell the AI the names of customer and project", async () => {
    answerWith([]);
    await elaborate(member, { web: true }).expect(200);
    expect(model.requests[0]?.input).not.toContain("Lichtblau");
    expect(dataOf(model.requests[0]?.input ?? "")).toMatchObject({
      titel: "WLAN-Controller umziehen",
      kunde: null,
      projekt: "",
    });
  });

  it("lets no address through that the searches did not find", async () => {
    const pages = [
      GUIDE,
      { title: "", url: "http://forum.example.org/faden?id=7" },
      { title: "Falle", url: "javascript:alert(1)" },
    ];
    answerWith(
      [
        "https://boese.example/anmelden",
        "javascript:alert(1)",
        "kein link",
        "http://forum.example.org/faden?id=7",
        GUIDE.url,
        `${GUIDE.url} `,
      ],
      1,
      pages,
    );
    const response = await elaborate(member, { web: true }).expect(200);
    expect(streamEvents<AiElaborationResult>(response).at(-1)).toMatchObject({
      result: {
        quellen: [
          { title: "forum.example.org", url: "http://forum.example.org/faden?id=7" },
          { title: "Umzug des Controllers", url: GUIDE.url },
        ],
      },
    });
  });

  it("counts the searches with their price into the budget", async () => {
    await settings({ webSearch: { pricePerThousandUsd: 20 } });
    answerWith([], 3);
    await elaborate(member, { web: true }).expect(200);
    const call = await lastCall();
    expect(call).toMatchObject({ webSearches: 3, inputTokens: 5000, outputTokens: 500 });
    // 5000 × 2 $ + 500 × 10 $ per million, and three searches at 20 $ per thousand.
    expect(Number(call.costUsd)).toBeCloseTo(0.015 + 0.06, 6);
  });

  it("counts the searches of a call that broke off", async () => {
    model.answer = (request) => {
      request.onUsage({ input: 800, output: 5, searches: 2 });
      return Promise.reject(new AiClientError("UNAVAILABLE", "gone"));
    };
    const response = await elaborate(member, { web: true }).expect(503);
    expect(refusalOf(response).code).toBe("AI_UNAVAILABLE");
    const call = await lastCall();
    expect(call).toMatchObject({ webSearches: 2, outcome: "ERROR" });
    expect(Number(call.costUsd)).toBeGreaterThanOrEqual(0.02);
  });

  it("reserves the price of the searches before the call, and does not start without it", async () => {
    let during = 0;
    model.answer = async (request) => {
      during = Number((await lastCall()).costUsd);
      request.onUsage({ input: 0, output: 0, searches: 0 });
      return { text: JSON.stringify({ ...PLAN, quellen: [] }), stop: "end", found: [] };
    };
    await elaborate(member, { web: true }).expect(200);
    expect(during).toBeCloseTo(0.03, 6);
    // Nothing was searched: nothing is left of it.
    expect(Number((await lastCall()).costUsd)).toBe(0);

    // Two cents are left, three searches can cost three: with the web refused, without it not.
    await settings({ monthlyBudgetUsd: 0.02 });
    const refused = await elaborate(member, { web: true }).expect(409);
    expect(refusalOf(refused).code).toBe("AI_BUDGET_REACHED");
    model.answerWith(JSON.stringify(PLAN));
    await elaborate(member).expect(200);
  });

  it("is refused while the admin does not allow it", async () => {
    await settings({ webSearch: { allowed: false } });
    answerWith([]);
    const refused = await elaborate(member, { web: true }).expect(403);
    expect(refusalOf(refused).code).toBe("AI_WEB_OFF");
    expect(model.requests).toHaveLength(0);
    expect(await t.prisma.aiCall.count()).toBe(0);
  });

  it("says when Anthropic refuses the search", async () => {
    model.answer = () => Promise.reject(new AiClientError("REJECTED", "status 400"));
    const refused = await elaborate(member, { web: true }).expect(502);
    expect(refusalOf(refused).code).toBe("AI_WEB_REJECTED");
  });

  it("refuses an answer without the list of sources, and other bodies", async () => {
    model.answerWith(JSON.stringify(PLAN));
    const response = await elaborate(member, { web: true }).expect(200);
    expect(streamEvents(response).at(-1)).toEqual({ type: "error", code: "AI_INVALID_ANSWER" });
    await elaborate(member, { web: "ja" }).expect(400);
    await elaborate(member, { web: true, domains: ["x.example"] }).expect(400);
  });
});

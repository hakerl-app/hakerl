import type { AiRisk, AiShred, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../src/ai/ai-client.js";
import { asText, dataOf, FakeAiClient, refusalOf, streamEvents } from "./ai-model.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// K11 "Schreddern" and K15 "Risiko-Check": the gate like every AI call (switch, project,
// budget, daily limit, rights), the checked answer, the log, and the takeover.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const STEPS: AiShred = {
  schritte: [
    { titel: "Seriennummer notieren", minuten: 5 },
    { titel: "Ersatzgerät bestellen", minuten: 15 },
    { titel: "Router tauschen", minuten: 45 },
    { titel: "Verbindung prüfen", minuten: 10 },
  ],
};
const HINTS: AiRisk = {
  hinweise: [
    {
      titel: "Keine Sicherung",
      begruendung: "Die Konfiguration ginge verloren.",
      vorschlag: "Vorher sichern.",
    },
    {
      titel: "Termin offen",
      begruendung: "Das Büro wäre ohne Netz.",
      vorschlag: "Mit dem Kunden abstimmen.",
    },
  ],
};

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;
let stranger: string;
let strangerId: string;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" });
  strangerId = (await t.createUser({ email: "fremd@example.com", name: "Fremde Person" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  stranger = await t.login("fremd@example.com");
  await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
  await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);
  const project = await post(t.app, "/api/projects")
    .set("Cookie", member)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = (project.body as { id: string }).id;
  const task = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", member)
    .send({
      title: "Router tauschen",
      description: "Der alte Router fällt oft aus.",
      due: { date: "2026-12-04", time: "09:30" },
    })
    .expect(201);
  taskId = (task.body as { id: string }).id;
  await post(t.app, `/api/tasks/${taskId}/subtasks`)
    .set("Cookie", member)
    .send({ title: "Ersatzgerät aussuchen" })
    .expect(201);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const shred = (cookie: string, id = taskId) =>
  asText(post(t.app, `/api/ai/tasks/${id}/shred`).set("Cookie", cookie));
const risk = (cookie: string, id = taskId) =>
  asText(post(t.app, `/api/ai/tasks/${id}/risk`).set("Cookie", cookie));
const calls = () => t.prisma.aiCall.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const settings = (body: object) =>
  put(t.app, "/api/ai/settings").set("Cookie", admin).send(body).expect(200);
const taskNow = async () =>
  (await get(t.app, `/api/tasks/${taskId}`).set("Cookie", member).expect(200)).body as TaskDetails;
const share = (role: "READ" | "EDIT") =>
  put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", member)
    .send({ users: [{ userId: strangerId, role }] })
    .expect(200);

describe("Schreddern (K11)", () => {
  beforeEach(() => {
    model.answerWith(JSON.stringify(STEPS));
  });

  it("gives the model title, description, checklist, project and customer, and streams the steps", async () => {
    const response = await shred(member).expect(200);
    expect(streamEvents<AiShred>(response).at(-1)).toMatchObject({ type: "result", result: STEPS });
    const [request] = model.requests;
    expect(request?.fn).toBe("SHRED");
    expect(dataOf(request?.input ?? "")).toEqual({
      titel: "Router tauschen",
      beschreibung: "Der alte Router fällt oft aus.",
      projekt: "Kunden-Onboarding",
      kunde: null,
      unteraufgaben: [{ titel: "Ersatzgerät aussuchen", erledigt: false }],
    });
    // The log has the function, never the content.
    const [call] = await calls();
    expect(call).toMatchObject({ function: "SHRED", outcome: "OK", inputTokens: 1000 });
    expect(JSON.stringify(call)).not.toContain("Router");
    // Without "Übernehmen" nothing changes.
    expect((await taskNow()).subtasks.map((subtask) => subtask.title)).toEqual([
      "Ersatzgerät aussuchen",
    ]);
  });

  it("refuses an empty list, more than eight steps and minutes outside 5 to 120", async () => {
    const step = { titel: "Schritt", minuten: 10 };
    for (const answer of [
      { schritte: [] },
      { schritte: Array.from({ length: 9 }, () => step) },
      { schritte: [{ titel: "Schritt", minuten: 3 }] },
      { schritte: [{ titel: "Schritt", minuten: 121 }] },
    ]) {
      model.answerWith(JSON.stringify(answer));
      const response = await shred(member).expect(200);
      expect(streamEvents(response).at(-1)).toEqual({ type: "error", code: "AI_INVALID_ANSWER" });
    }
    // Eight are taken.
    model.answerWith(JSON.stringify({ schritte: Array.from({ length: 8 }, () => step) }));
    expect(streamEvents(await shred(member).expect(200)).at(-1)).toMatchObject({ type: "result" });
  });

  it("takes the chosen steps over below the checklist, with their minutes", async () => {
    const response = await post(t.app, `/api/ai/tasks/${taskId}/shred/apply`)
      .set("Cookie", member)
      .send({
        schritte: [
          { titel: "Seriennummer notieren", minuten: 5 },
          { titel: "Router tauschen", minuten: null },
        ],
      })
      .expect(200);
    expect(
      (response.body as TaskDetails).subtasks.map(({ title, minutes, position }) => ({
        title,
        minutes,
        position,
      })),
    ).toEqual([
      { title: "Ersatzgerät aussuchen", minutes: null, position: 0 },
      { title: "Seriennummer notieren", minutes: 5, position: 1 },
      { title: "Router tauschen", minutes: null, position: 2 },
    ]);
    // No AI call for the takeover.
    expect(model.requests).toEqual([]);
    await post(t.app, `/api/ai/tasks/${taskId}/shred/apply`)
      .set("Cookie", member)
      .send({ schritte: [] })
      .expect(400);
  });

  it("is for people who may change the task: readers and strangers are refused", async () => {
    expect(refusalOf(await shred(stranger).expect(404)).code).toBe("NOT_FOUND");
    await share("READ");
    expect(refusalOf(await shred(stranger).expect(403)).code).toBe("FORBIDDEN");
    await post(t.app, `/api/ai/tasks/${taskId}/shred/apply`)
      .set("Cookie", stranger)
      .send({ schritte: [{ titel: "Mehr", minuten: 5 }] })
      .expect(403);
    await share("EDIT");
    await shred(stranger).expect(200);
    expect(model.requests).toHaveLength(1);
  });
});

describe("Risiko-Check (K15)", () => {
  beforeEach(() => {
    model.answerWith(JSON.stringify(HINTS));
  });

  it("gives the model title, description, due date, customer and checklist, and streams the hints", async () => {
    const response = await risk(member).expect(200);
    expect(streamEvents<AiRisk>(response).at(-1)).toMatchObject({ type: "result", result: HINTS });
    const [request] = model.requests;
    expect(request?.fn).toBe("RISK");
    expect(dataOf(request?.input ?? "")).toEqual({
      titel: "Router tauschen",
      beschreibung: "Der alte Router fällt oft aus.",
      faellig: "2026-12-04 09:30",
      kunde: null,
      unteraufgaben: [{ titel: "Ersatzgerät aussuchen", erledigt: false }],
    });
    expect(await calls()).toMatchObject([{ function: "RISK", outcome: "OK" }]);
    // Nothing is taken over by itself.
    const task = await taskNow();
    expect(task.subtasks).toHaveLength(1);
    expect(task.commentCount).toBe(0);
  });

  it("keeps at most three hints and refuses none at all", async () => {
    const hint = { titel: "Hinweis", begruendung: "Weil.", vorschlag: "So." };
    model.answerWith(JSON.stringify({ hinweise: [hint, hint, hint, hint] }));
    const four = streamEvents<AiRisk>(await risk(member).expect(200)).at(-1);
    expect(four).toMatchObject({ type: "result" });
    expect(four?.type === "result" ? four.result.hinweise : []).toHaveLength(3);
    model.answerWith(JSON.stringify({ hinweise: [] }));
    expect(streamEvents(await risk(member).expect(200)).at(-1)).toEqual({
      type: "error",
      code: "AI_INVALID_ANSWER",
    });
  });

  it("is refused for readers and strangers", async () => {
    expect(refusalOf(await risk(stranger).expect(404)).code).toBe("NOT_FOUND");
    await share("READ");
    expect(refusalOf(await risk(stranger).expect(403)).code).toBe("FORBIDDEN");
    expect(model.requests).toEqual([]);
  });
});

describe("the gate for both (K6, K7, K8)", () => {
  beforeEach(() => {
    model.answerWith(JSON.stringify(STEPS));
  });

  it("needs a sign-in for every endpoint", async () => {
    await post(t.app, `/api/ai/tasks/${taskId}/shred`).expect(401);
    await post(t.app, `/api/ai/tasks/${taskId}/risk`).expect(401);
    await post(t.app, `/api/ai/tasks/${taskId}/shred/apply`)
      .send({ schritte: [{ titel: "Mehr", minuten: 5 }] })
      .expect(401);
    expect(model.requests).toEqual([]);
  });

  it("is closed while the AI is off, or off for the project", async () => {
    await settings({ enabled: false });
    expect(refusalOf(await shred(member).expect(403)).code).toBe("AI_OFF");
    expect(refusalOf(await risk(member).expect(403)).code).toBe("AI_OFF");
    await settings({ enabled: true });
    await t.prisma.project.update({ where: { id: projectId }, data: { aiEnabled: false } });
    expect(refusalOf(await shred(member).expect(403)).code).toBe("AI_PROJECT_OFF");
    expect(refusalOf(await risk(member).expect(403)).code).toBe("AI_PROJECT_OFF");
    expect(model.requests).toEqual([]);
  });

  it("is closed when the budget is reached and after the daily limit", async () => {
    await settings({ monthlyBudgetUsd: 0 });
    expect(refusalOf(await shred(member).expect(409)).code).toBe("AI_BUDGET_REACHED");
    await settings({ monthlyBudgetUsd: 20, dailyLimit: 1 });
    await shred(member).expect(200);
    expect(refusalOf(await risk(member).expect(429)).code).toBe("AI_DAILY_LIMIT");
    expect(model.requests).toHaveLength(1);
  });

  it("uses the model the admin has set for each function", async () => {
    await settings({
      models: { SHRED: "claude-sonnet-5-5", RISK: "claude-haiku-5-5" },
    });
    await shred(member).expect(200);
    model.answerWith(JSON.stringify(HINTS));
    await risk(member).expect(200);
    expect(model.requests.map((request) => request.model)).toEqual([
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
    // The other functions keep theirs.
    const info = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    expect((info.body as { models: Record<string, string> }).models).toMatchObject({
      ELABORATE: "claude-sonnet-5-5",
      SUMMARY: "claude-haiku-5-5",
    });
  });
});

describe("minutes of a checklist item (K11)", () => {
  it("are set by hand, cleared, and checked by the server", async () => {
    const [item] = (await taskNow()).subtasks;
    const id = item?.id ?? "";
    const set = await patch(t.app, `/api/subtasks/${id}`)
      .set("Cookie", member)
      .send({ minutes: 25 })
      .expect(200);
    expect((set.body as TaskDetails).subtasks[0]?.minutes).toBe(25);
    for (const minutes of [0, 601, 2.5, "10"]) {
      await patch(t.app, `/api/subtasks/${id}`).set("Cookie", member).send({ minutes }).expect(400);
    }
    const cleared = await patch(t.app, `/api/subtasks/${id}`)
      .set("Cookie", member)
      .send({ minutes: null })
      .expect(200);
    expect((cleared.body as TaskDetails).subtasks[0]?.minutes).toBeNull();
    // A stranger cannot change them.
    await patch(t.app, `/api/subtasks/${id}`)
      .set("Cookie", stranger)
      .send({ minutes: 5 })
      .expect(404);
  });
});

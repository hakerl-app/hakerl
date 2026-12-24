import type { AiHandover, AiHandoverAnswer, AiHandoverContext, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../src/ai/ai-client.js";
import { HANDOVER_SYSTEM } from "../src/ai/prompts/handover.js";
import { asText, dataOf, FakeAiClient, refusalOf, streamEvents } from "./ai-model.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// K16 "Übergabe": whom the user can hand over to, what goes to the model (never a task the
// deputy may not see, never a task of a project where the AI is off), the gate like every AI
// call, and "Übergeben" with its check of the rights for every task.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const ANSWER: AiHandoverAnswer = {
  zusammenfassung: "Zwei Aufgaben stehen an. Der Router drängt.",
  aufgaben: [
    { aufgabe: 1, stand: "Ersatzgerät ist bestellt.", naechsterSchritt: "Termin abstimmen." },
    { aufgabe: 2, stand: "Noch offen.", naechsterSchritt: "Angebot anfragen." },
    // Not given to the model, and a repeat: both are dropped.
    { aufgabe: 9, stand: "Erfunden.", naechsterSchritt: "Nichts." },
    { aufgabe: 1, stand: "Doppelt.", naechsterSchritt: "Nichts." },
  ],
};

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;
let deputy: string;
let stranger: string;
let memberId: string;
let deputyId: string;
let strangerId: string;
let shared: string;
let router: string;
let offer: string;
let secret: string;
let quiet: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

const project = async (cookie: string, name: string) =>
  (
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookie)
        .send({ name, visibility: "PRIVATE" })
        .expect(201)
    ).body as { id: string }
  ).id;
const share = (cookie: string, projectId: string, users: { userId: string; role: string }[]) =>
  put(t.app, `/api/projects/${projectId}/shares`).set("Cookie", cookie).send({ users }).expect(200);
const task = async (cookie: string, projectId: string, body: object) =>
  (
    (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookie)
        .send(body)
        .expect(201)
    ).body as { id: string }
  ).id;

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  model.answerWith(JSON.stringify(ANSWER));
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  deputyId = (await t.createUser({ email: "vertretung@example.com", name: "Dora Vogel" })).id;
  strangerId = (await t.createUser({ email: "fremd@example.com", name: "Fremde Person" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  deputy = await t.login("vertretung@example.com");
  stranger = await t.login("fremd@example.com");
  await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
  await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);

  // Shared with the deputy: two tasks of Max, one of nobody, one done.
  shared = await project(member, "Kunden-Onboarding");
  await share(member, shared, [{ userId: deputyId, role: "EDIT" }]);
  router = await task(member, shared, {
    title: "Router tauschen",
    description: "GEHEIME BESCHREIBUNG",
    due: { date: "2026-12-02", time: "09:30" },
    priority: "HIGH",
    assigneeIds: [memberId],
  });
  await post(t.app, `/api/tasks/${router}/comments`)
    .set("Cookie", member)
    .send({ body: "Ersatzgerät ist bestellt." })
    .expect(201);
  offer = await task(member, shared, { title: "Angebot schreiben", assigneeIds: [memberId] });
  await task(member, shared, { title: "Niemandes Aufgabe" });
  const done = await task(member, shared, { title: "Schon erledigt", assigneeIds: [memberId] });
  await t.prisma.task.update({ where: { id: done }, data: { done: true, doneAt: new Date() } });
  // Not shared with the deputy.
  const own = await project(member, "Personal");
  secret = await task(member, own, { title: "Gehaltsliste prüfen", assigneeIds: [memberId] });
  // Shared, but the AI is off there.
  const off = await project(member, "Verträge");
  await share(member, off, [{ userId: deputyId, role: "READ" }]);
  quiet = await task(member, off, { title: "Vertrag lesen", assigneeIds: [memberId] });
  await t.prisma.project.update({ where: { id: off }, data: { aiEnabled: false } });
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const propose = (cookie: string, body: object) =>
  asText(post(t.app, "/api/ai/handover").set("Cookie", cookie).send(body));
const apply = (cookie: string, body: object) =>
  post(t.app, "/api/ai/handover/apply").set("Cookie", cookie).send(body);
const codeOf = (response: { body: unknown }) => (response.body as { code: string }).code;
const settings = (body: object) =>
  put(t.app, "/api/ai/settings").set("Cookie", admin).send(body).expect(200);
const details = async (id: string) =>
  (await get(t.app, `/api/tasks/${id}`).set("Cookie", member).expect(200)).body as TaskDetails;
const comments = async (id: string) =>
  (
    (await get(t.app, `/api/tasks/${id}/comments`).set("Cookie", member).expect(200)).body as {
      body: string;
      mentions: { id: string }[];
    }[]
  ).map(({ body, mentions }) => ({ body, mentions: mentions.map((mention) => mention.id) }));

describe("whom to hand over to (K16)", () => {
  it("is everybody who shares a project with the user, never the user or a stranger", async () => {
    const people = await get(t.app, "/api/ai/handover/people").set("Cookie", member).expect(200);
    expect((people.body as { id: string; name: string }[]).map((person) => person.name)).toEqual([
      "Dora Vogel",
    ]);
    await get(t.app, "/api/ai/handover/people").expect(401);
  });

  it("is everybody once the user has a project of visibility Team", async () => {
    await post(t.app, "/api/projects")
      .set("Cookie", admin)
      .send({ name: "Intern", visibility: "TEAM" })
      .expect(201);
    const people = await get(t.app, "/api/ai/handover/people").set("Cookie", member).expect(200);
    expect((people.body as { name: string }[]).map((person) => person.name)).toEqual([
      "Anna Kern",
      "Dora Vogel",
      "Fremde Person",
    ]);
  });

  it("refuses a deputy who shares no project with the user, and the user themself", async () => {
    for (const id of [strangerId, memberId]) {
      expect(refusalOf(await propose(member, { deputyId: id }).expect(400)).code).toBe(
        "HANDOVER_DEPUTY",
      );
    }
    await propose(member, { deputyId, from: "2026-12-10", until: "2026-12-01" }).expect(400);
    expect(model.requests).toEqual([]);
  });

  it("says so when no open task is assigned to the user", async () => {
    expect(refusalOf(await propose(deputy, { deputyId: memberId }).expect(409)).code).toBe(
      "HANDOVER_NOTHING",
    );
    expect(model.requests).toEqual([]);
    expect(await t.prisma.aiCall.count()).toBe(0);
  });
});

describe("the report (K16)", () => {
  it("gives the model the open tasks of the user the deputy may see, with the newest comment", async () => {
    const response = await propose(member, {
      deputyId,
      from: "2026-12-01",
      until: "2026-12-12",
    }).expect(200);
    const [request] = model.requests;
    expect(request?.fn).toBe("HANDOVER");
    expect(request?.system).toBe(HANDOVER_SYSTEM);
    expect(dataOf(request?.input ?? "")).toMatchObject({
      vertretung: "Dora Vogel",
      zeitraum: { von: "2026-12-01", bis: "2026-12-12" },
      aufgaben: [
        {
          nr: 1,
          titel: "Router tauschen",
          projekt: "Kunden-Onboarding",
          kunde: null,
          prioritaet: "hoch",
          faellig: "2026-12-02",
          uhrzeit: "09:30",
          letzterKommentar: { autor: "Max Steiner", text: "Ersatzgerät ist bestellt." },
        },
        { nr: 2, titel: "Angebot schreiben", faellig: null, letzterKommentar: null },
      ],
    });
    // What the deputy may not see, and what keeps the AI out, never goes to the model.
    for (const text of ["Gehaltsliste", "Vertrag lesen", "GEHEIME", "Niemandes", "erledigt"]) {
      expect(request?.input).not.toContain(text);
    }

    const events = streamEvents<AiHandover>(response);
    const context = (events[0] as { type: "context"; context: AiHandoverContext }).context;
    expect(context.tasks.map((entry) => entry.id)).toEqual([router, offer]);
    expect(context.titleOnly.map((entry) => entry.id)).toEqual([quiet]);
    expect(context.noAccess.map((entry) => entry.id)).toEqual([secret]);
    const last = events.at(-1);
    if (last?.type !== "result") throw new Error("no result");
    expect(last.result.summary).toBe("Zwei Aufgaben stehen an. Der Router drängt.");
    expect(
      last.result.entries.map(({ task, state, nextStep }) => [task.id, state, nextStep]),
    ).toEqual([
      [router, "Ersatzgerät ist bestellt.", "Termin abstimmen."],
      [offer, "Noch offen.", "Angebot anfragen."],
    ]);
    expect(last.result.titleOnly).toMatchObject([{ task: { id: quiet }, state: "", nextStep: "" }]);
    // The task the deputy may not see is not in the report.
    expect(JSON.stringify(last.result)).not.toContain(secret);
    // The log has the function, never the content; the report is not stored.
    const [call] = await t.prisma.aiCall.findMany();
    expect(call).toMatchObject({ function: "HANDOVER", outcome: "OK", projectId: null });
    expect(JSON.stringify(call)).not.toContain("Router");
  });

  it("leaves out a task the user may only read: it cannot be handed over", async () => {
    const read = await project(admin, "Nur lesen");
    await share(admin, read, [
      { userId: memberId, role: "READ" },
      { userId: deputyId, role: "EDIT" },
    ]);
    const foreign = await task(admin, read, { title: "Fremde Aufgabe", assigneeIds: [memberId] });
    const events = streamEvents<AiHandover>(await propose(member, { deputyId }).expect(200));
    const context = (events[0] as { type: "context"; context: AiHandoverContext }).context;
    const all = [...context.tasks, ...context.titleOnly, ...context.noAccess].map(
      (entry) => entry.id,
    );
    expect(all).not.toContain(foreign);
    expect(model.requests.at(-1)?.input).not.toContain("Fremde Aufgabe");
  });

  it("asks no model when nothing may go to it, but shows the titles", async () => {
    await t.prisma.project.update({ where: { id: shared }, data: { aiEnabled: false } });
    const events = streamEvents<AiHandover>(await propose(member, { deputyId }).expect(200));
    expect(model.requests).toEqual([]);
    const last = events.at(-1);
    if (last?.type !== "result") throw new Error("no result");
    expect(last.result.entries).toEqual([]);
    expect(last.result.titleOnly.map((entry) => entry.task.title).sort()).toEqual([
      "Angebot schreiben",
      "Router tauschen",
      "Vertrag lesen",
    ]);
    expect(await t.prisma.aiCall.count()).toBe(0);
  });

  it("passes the same gate as every AI call: switch, budget, daily limit, model", async () => {
    await settings({ enabled: false });
    expect(refusalOf(await propose(member, { deputyId }).expect(403)).code).toBe("AI_OFF");
    await settings({ enabled: true, monthlyBudgetUsd: 0 });
    expect(refusalOf(await propose(member, { deputyId }).expect(409)).code).toBe(
      "AI_BUDGET_REACHED",
    );
    await settings({
      monthlyBudgetUsd: 20,
      dailyLimit: 1,
      models: { HANDOVER: "claude-haiku-5-5" },
    });
    await propose(member, { deputyId }).expect(200);
    expect(refusalOf(await propose(member, { deputyId }).expect(429)).code).toBe("AI_DAILY_LIMIT");
    expect(model.requests.map((request) => request.model)).toEqual(["claude-haiku-5-5"]);
    await post(t.app, "/api/ai/handover").send({ deputyId }).expect(401);
  });
});

describe("Übergeben (K16)", () => {
  it("writes a comment that names the deputy on each chosen task and makes them responsible", async () => {
    const response = await apply(member, {
      deputyId,
      tasks: [
        { taskId: router, state: "Ersatzgerät ist bestellt.", nextStep: "Termin abstimmen." },
        { taskId: quiet, state: "", nextStep: "Bis Freitag lesen." },
      ],
    }).expect(200);
    expect(response.body).toEqual({
      deputy: { id: deputyId, name: "Dora Vogel", initials: expect.any(String) },
      count: 2,
    });
    expect((await details(router)).assignees.map((person) => person.id).sort()).toEqual(
      [memberId, deputyId].sort(),
    );
    // The history says that it was handed over, and to whom (A12).
    expect(
      await t.prisma.taskEvent.findFirst({ where: { taskId: router, kind: "HANDED_OVER" } }),
    ).toMatchObject({ after: { id: deputyId, name: "Dora Vogel" } });
    expect((await comments(router)).at(-1)).toEqual({
      body: "Übergabe an @Dora Vogel.\nStand: Ersatzgerät ist bestellt.\nNächster Schritt: Termin abstimmen.",
      mentions: [deputyId],
    });
    expect((await comments(quiet)).at(-1)?.body).toBe(
      "Übergabe an @Dora Vogel.\nNächster Schritt: Bis Freitag lesen.",
    );
    // The task not chosen stays as it was.
    expect((await details(offer)).assignees.map((person) => person.id)).toEqual([memberId]);
    // The deputy is told they were named, and that they are responsible now.
    const told = await t.prisma.notification.findMany({ where: { userId: deputyId } });
    expect(told.filter((entry) => entry.type === "MENTIONED")).toHaveLength(2);
    expect(told.filter((entry) => entry.type === "ASSIGNED")).toHaveLength(2);
    // No AI call for the takeover.
    expect(model.requests).toEqual([]);
  });

  it("needs a sign-in", async () => {
    await post(t.app, "/api/ai/handover/apply")
      .send({ deputyId, tasks: [{ taskId: router, state: "a", nextStep: "b" }] })
      .expect(401);
    expect(await comments(router)).toHaveLength(1);
  });

  it("hands over a task the deputy sees through its own project, archived or not (A17)", async () => {
    // The stranger's project "Intern", which Dora reads and Max does not see; the task stands
    // in Max's "Weiteres" too, where he is responsible for it.
    const home = await project(stranger, "Intern");
    await share(stranger, home, [{ userId: deputyId, role: "READ" }]);
    const further = await project(member, "Weiteres");
    await share(member, further, [{ userId: strangerId, role: "EDIT" }]);
    const placed = await task(stranger, home, { title: "Server prüfen" });
    await post(t.app, `/api/tasks/${placed}/projects`)
      .set("Cookie", stranger)
      .send({ projectId: further })
      .expect(201);
    await patch(t.app, `/api/tasks/${placed}`)
      .set("Cookie", stranger)
      .send({ assigneeIds: [memberId] })
      .expect(200);
    // Archived or not: the same answer, nothing tells Max of the archive of "Intern".
    await post(t.app, `/api/projects/${home}/archive`).set("Cookie", stranger).expect(200);
    await apply(member, {
      deputyId,
      tasks: [{ taskId: placed, state: "a", nextStep: "b" }],
    }).expect(200);
  });

  it("checks the rights for every task before it writes anything", async () => {
    // A task the deputy may not see.
    expect(
      codeOf(
        await apply(member, {
          deputyId,
          tasks: [
            { taskId: router, state: "a", nextStep: "b" },
            { taskId: secret, state: "a", nextStep: "b" },
          ],
        }).expect(400),
      ),
    ).toBe("HANDOVER_DEPUTY");
    expect(await comments(router)).toHaveLength(1);
    expect((await details(router)).assignees).toHaveLength(1);
    // A task the user may only read.
    const read = await project(admin, "Nur lesen");
    await share(admin, read, [
      { userId: memberId, role: "READ" },
      { userId: deputyId, role: "EDIT" },
    ]);
    const foreign = await task(admin, read, { title: "Fremde Aufgabe", assigneeIds: [memberId] });
    await apply(member, {
      deputyId,
      tasks: [{ taskId: foreign, state: "a", nextStep: "b" }],
    }).expect(403);
    // A stranger, and a deputy the user shares nothing with.
    await apply(stranger, {
      deputyId,
      tasks: [{ taskId: router, state: "a", nextStep: "b" }],
    }).expect(400);
    expect(
      codeOf(
        await apply(member, {
          deputyId: strangerId,
          tasks: [{ taskId: router, state: "a", nextStep: "b" }],
        }).expect(400),
      ),
    ).toBe("HANDOVER_DEPUTY");
    await apply(member, { deputyId, tasks: [] }).expect(400);
    await apply(member, {
      deputyId,
      tasks: [
        { taskId: router, state: "a", nextStep: "b" },
        { taskId: router, state: "a", nextStep: "b" },
      ],
    }).expect(400);
    expect(await comments(router)).toHaveLength(1);
  });
});

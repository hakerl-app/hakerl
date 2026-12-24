import type { AiMerge, MergeResult, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../src/ai/ai-client.js";
import { asText, dataOf, FakeAiClient, refusalOf, streamEvents } from "./ai-model.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// K14 "Zusammenführen": the rules (two different tasks, the right to change both, no
// repetition, not two customers), the gate like every AI call, the proposal, the takeover
// and "Rückgängig" (G5).

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const PROPOSAL: AiMerge = {
  titel: "Router bei Zeller tauschen",
  beschreibung: "Der alte Router fällt oft aus. Der Kunde wünscht einen Termin am Morgen.",
  unteraufgaben: [
    { titel: "Ersatzgerät aussuchen", erledigt: false },
    { titel: "Termin abstimmen", erledigt: false },
  ],
  offenePunkte: ["Wer bezahlt das Gerät?"],
};

let t: TestApp;
const model = new FakeAiClient();
let admin: string;
let member: string;
let memberId: string;
let stranger: string;
let strangerId: string;
let projectId: string;
let targetId: string;
let sourceId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(AiClient).useValue(model));
});

const newTask = async (cookie: string, project: string, body: object) =>
  (
    (
      await post(t.app, `/api/projects/${project}/tasks`)
        .set("Cookie", cookie)
        .send(body)
        .expect(201)
    ).body as { id: string }
  ).id;
const newProject = async (cookie: string, name: string) =>
  (
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookie)
        .send({ name, visibility: "PRIVATE" })
        .expect(201)
    ).body as { id: string }
  ).id;

beforeEach(async () => {
  await resetDatabase(t.prisma);
  model.requests.length = 0;
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  strangerId = (await t.createUser({ email: "fremd@example.com", name: "Fremde Person" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  stranger = await t.login("fremd@example.com");
  await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
  await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);
  projectId = await newProject(member, "Kunden-Onboarding");
  targetId = await newTask(member, projectId, {
    title: "Router tauschen",
    description: "Der alte Router fällt oft aus.",
    due: { date: "2026-12-10" },
  });
  sourceId = await newTask(member, projectId, {
    title: "Termin für Router",
    description: "Kunde wünscht einen Termin am Morgen.",
    due: { date: "2026-12-04", time: "09:30" },
    priority: "HIGH",
  });
  await post(t.app, `/api/tasks/${targetId}/subtasks`)
    .set("Cookie", member)
    .send({ title: "Ersatzgerät aussuchen" })
    .expect(201);
  await post(t.app, `/api/tasks/${sourceId}/subtasks`)
    .set("Cookie", member)
    .send({ title: "Termin abstimmen" })
    .expect(201);
  await post(t.app, `/api/tasks/${sourceId}/comments`)
    .set("Cookie", member)
    .send({ body: "Am liebsten vor 10 Uhr." })
    .expect(201);
  model.answerWith(JSON.stringify(PROPOSAL));
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const propose = (cookie: string, target = targetId, source = sourceId) =>
  asText(post(t.app, `/api/ai/tasks/${target}/merge/${source}`).set("Cookie", cookie));
const apply = (cookie: string, body: object, target = targetId, source = sourceId) =>
  post(t.app, `/api/ai/tasks/${target}/merge/${source}/apply`).set("Cookie", cookie).send(body);
const undo = (cookie: string, body: object, target = targetId, source = sourceId) =>
  post(t.app, `/api/ai/tasks/${target}/merge/${source}/undo`).set("Cookie", cookie).send(body);
const confirmed = {
  title: "Router bei Zeller tauschen",
  description: "Beides in einem.\n\nOffene Punkte:\n- Wer bezahlt das Gerät?",
  subtasks: [
    { title: "Ersatzgerät aussuchen", done: false },
    { title: "Termin abstimmen", done: true },
  ],
};
const codeOf = (response: { body: unknown }) => (response.body as { code: string }).code;
const details = async (id: string, cookie = member) =>
  (await get(t.app, `/api/tasks/${id}`).set("Cookie", cookie).expect(200)).body as TaskDetails;
const comments = async (id: string) =>
  (
    (await get(t.app, `/api/tasks/${id}/comments`).set("Cookie", member).expect(200)).body as {
      body: string;
    }[]
  ).map((comment) => comment.body);
const settings = (body: object) =>
  put(t.app, "/api/ai/settings").set("Cookie", admin).send(body).expect(200);
const share = (project: string, role: "READ" | "EDIT") =>
  put(t.app, `/api/projects/${project}/shares`)
    .set("Cookie", member)
    .send({ users: [{ userId: strangerId, role }] })
    .expect(200);

describe("the proposal (K14)", () => {
  it("gives the model both tasks with checklist and comments, as data, and changes nothing", async () => {
    const response = await propose(member).expect(200);
    expect(streamEvents<AiMerge>(response).at(-1)).toMatchObject({
      type: "result",
      result: PROPOSAL,
    });
    const [request] = model.requests;
    expect(request?.fn).toBe("MERGE");
    expect(dataOf(request?.input ?? "")).toEqual({
      ziel: {
        titel: "Router tauschen",
        beschreibung: "Der alte Router fällt oft aus.",
        unteraufgaben: [{ titel: "Ersatzgerät aussuchen", erledigt: false }],
        kommentare: [],
      },
      quelle: {
        titel: "Termin für Router",
        beschreibung: "Kunde wünscht einen Termin am Morgen.",
        unteraufgaben: [{ titel: "Termin abstimmen", erledigt: false }],
        kommentare: [{ autor: "Max Steiner", text: "Am liebsten vor 10 Uhr." }],
      },
    });
    // The log has the function, never the content.
    const [call] = await t.prisma.aiCall.findMany();
    expect(call).toMatchObject({ function: "MERGE", outcome: "OK" });
    expect(JSON.stringify(call)).not.toContain("Router");
    // Without "Zusammenführen" nothing changes.
    expect((await details(targetId)).title).toBe("Router tauschen");
    expect((await details(sourceId)).done).toBe(false);
  });

  it("keeps an item done that was done in one of the two, whatever the model says", async () => {
    const [item] = (await details(sourceId)).subtasks;
    await patch(t.app, `/api/subtasks/${item?.id ?? ""}`)
      .set("Cookie", member)
      .send({ done: true })
      .expect(200);
    const last = streamEvents<AiMerge>(await propose(member).expect(200)).at(-1);
    expect(last?.type === "result" ? last.result.unteraufgaben : []).toEqual([
      { titel: "Ersatzgerät aussuchen", erledigt: false },
      { titel: "Termin abstimmen", erledigt: true },
    ]);
  });

  it("gives the source its room even when the target is long", async () => {
    await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ maxInputChars: 600 })
      .expect(200);
    await patch(t.app, `/api/tasks/${targetId}`)
      .set("Cookie", member)
      .send({ description: "Lang. ".repeat(400) })
      .expect(200);
    for (let index = 0; index < 3; index++) {
      await post(t.app, `/api/tasks/${targetId}/comments`)
        .set("Cookie", member)
        .send({ body: `Kommentar ${String(index)} `.repeat(30) })
        .expect(201);
    }
    await propose(member).expect(200);
    const input = model.requests.at(-1)?.input ?? "";
    expect(input.length).toBeLessThanOrEqual(600);
    const data = dataOf(input) as { quelle: { titel: string; beschreibung: string } };
    // Titles first, then descriptions, for both alike.
    expect(data.quelle.titel).toBe("Termin für Router");
    expect(data.quelle.beschreibung).toBe("Kunde wünscht einen Termin am Morgen.");
  });

  it("refuses an answer without a title", async () => {
    model.answerWith(JSON.stringify({ ...PROPOSAL, titel: "" }));
    expect(streamEvents(await propose(member).expect(200)).at(-1)).toEqual({
      type: "error",
      code: "AI_INVALID_ANSWER",
    });
  });
});

describe("the rules of a merge (K14)", () => {
  it("is not for one task with itself", async () => {
    expect(refusalOf(await propose(member, targetId, targetId).expect(400)).code).toBe(
      "MERGE_SAME",
    );
    await apply(member, confirmed, targetId, targetId).expect(400);
    expect(model.requests).toEqual([]);
  });

  it("is not for a done task, and not twice for the same two", async () => {
    await apply(member, confirmed).expect(200);
    // Both histories say what happened (A12).
    const kinds = async (id: string) =>
      (await t.prisma.taskEvent.findMany({ where: { taskId: id }, select: { kind: true } })).map(
        (entry) => entry.kind,
      );
    expect(await kinds(targetId)).toContain("MERGED");
    expect(await kinds(sourceId)).toContain("MERGED");
    expect(codeOf(await apply(member, confirmed).expect(409))).toBe("MERGE_DONE");
    expect(refusalOf(await propose(member).expect(409)).code).toBe("MERGE_DONE");
    expect(refusalOf(await propose(member, sourceId, targetId).expect(409)).code).toBe(
      "MERGE_DONE",
    );
  });

  it("is not for a repeating task, on either side", async () => {
    const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };
    await patch(t.app, `/api/tasks/${sourceId}`)
      .set("Cookie", member)
      .send({ recurrence: weekly })
      .expect(200);
    expect(refusalOf(await propose(member).expect(409)).code).toBe("MERGE_RECURRING");
    expect(refusalOf(await propose(member, sourceId, targetId).expect(409)).code).toBe(
      "MERGE_RECURRING",
    );
    expect(codeOf(await apply(member, confirmed).expect(409))).toBe("MERGE_RECURRING");
    expect(model.requests).toEqual([]);
  });

  it("is not for two different customers; one customer and none is fine", async () => {
    const customer = async (name: string, code: string) =>
      (
        (await post(t.app, "/api/customers").set("Cookie", admin).send({ name, code }).expect(201))
          .body as { id: string }
      ).id;
    const zeller = await customer("Zeller GmbH", "zel");
    const huber = await customer("Huber KG", "hub");
    await patch(t.app, `/api/tasks/${targetId}`)
      .set("Cookie", member)
      .send({ customerId: zeller })
      .expect(200);
    await propose(member).expect(200);
    await patch(t.app, `/api/tasks/${sourceId}`)
      .set("Cookie", member)
      .send({ customerId: huber })
      .expect(200);
    expect(refusalOf(await propose(member).expect(409)).code).toBe("MERGE_CUSTOMERS");
    expect(codeOf(await apply(member, confirmed).expect(409))).toBe("MERGE_CUSTOMERS");
    // The customer of the project counts as the task's.
    await patch(t.app, `/api/tasks/${sourceId}`)
      .set("Cookie", member)
      .send({ customerId: null })
      .expect(200);
    await t.prisma.project.update({ where: { id: projectId }, data: { customerId: huber } });
    expect(refusalOf(await propose(member).expect(409)).code).toBe("MERGE_CUSTOMERS");
    expect(model.requests).toHaveLength(1);
  });

  it("needs the right to change both: strangers and readers are refused, on either side", async () => {
    expect(refusalOf(await propose(stranger).expect(404)).code).toBe("NOT_FOUND");
    await share(projectId, "READ");
    expect(refusalOf(await propose(stranger).expect(403)).code).toBe("FORBIDDEN");
    await apply(stranger, confirmed).expect(403);
    await undo(stranger, {
      target: {
        title: "x",
        description: "",
        subtasks: [],
        assigneeIds: [],
        labelIds: [],
        dueDate: null,
        dueAt: null,
        priority: "NONE",
      },
      source: { done: false, doneAt: null, archivedAt: null },
      commentIds: [targetId, sourceId],
    }).expect(403);

    // Own target, foreign source: the source is refused as well.
    const own = await newTask(stranger, await newProject(stranger, "Eigenes"), { title: "Eigen" });
    expect(refusalOf(await propose(stranger, own, sourceId).expect(403)).code).toBe("FORBIDDEN");
    await apply(stranger, confirmed, own, sourceId).expect(403);
    await share(projectId, "EDIT");
    await propose(stranger, own, sourceId).expect(200);
    expect(model.requests).toHaveLength(1);
  });
});

describe("a sign-in (K14)", () => {
  it("is needed for every endpoint", async () => {
    await post(t.app, `/api/ai/tasks/${targetId}/merge/${sourceId}`).expect(401);
    await post(t.app, `/api/ai/tasks/${targetId}/merge/${sourceId}/apply`)
      .send(confirmed)
      .expect(401);
    await post(t.app, `/api/ai/tasks/${targetId}/merge/${sourceId}/undo`).send({}).expect(401);
    expect(model.requests).toEqual([]);
  });
});

describe("the gate (K6, K7, K8)", () => {
  it("is closed while the AI is off, or off for the project of either task", async () => {
    await settings({ enabled: false });
    expect(refusalOf(await propose(member).expect(403)).code).toBe("AI_OFF");
    await settings({ enabled: true });
    const other = await newProject(member, "Zweites Projekt");
    const elsewhere = await newTask(member, other, { title: "Router woanders" });
    await t.prisma.project.update({ where: { id: other }, data: { aiEnabled: false } });
    expect(refusalOf(await propose(member, targetId, elsewhere).expect(403)).code).toBe(
      "AI_PROJECT_OFF",
    );
    expect(refusalOf(await propose(member, elsewhere, targetId).expect(403)).code).toBe(
      "AI_PROJECT_OFF",
    );
    expect(model.requests).toEqual([]);
    // Nor is the merge itself, though it calls no AI.
    expect(codeOf(await apply(member, confirmed, targetId, elsewhere).expect(403))).toBe(
      "AI_PROJECT_OFF",
    );
  });

  it("is closed when the budget is reached and after the daily limit, and uses the set model", async () => {
    await settings({ monthlyBudgetUsd: 0 });
    expect(refusalOf(await propose(member).expect(409)).code).toBe("AI_BUDGET_REACHED");
    await settings({ monthlyBudgetUsd: 20, dailyLimit: 1, models: { MERGE: "claude-haiku-5-5" } });
    await propose(member).expect(200);
    expect(refusalOf(await propose(member).expect(429)).code).toBe("AI_DAILY_LIMIT");
    expect(model.requests.map((request) => request.model)).toEqual(["claude-haiku-5-5"]);
  });
});

describe("taking the merge over, and back (K14, G5)", () => {
  it("lets who watched either task watch the merged one (D7)", async () => {
    await share(projectId, "READ");
    await put(t.app, `/api/tasks/${sourceId}/watch`).set("Cookie", stranger).expect(200);
    await put(t.app, `/api/tasks/${targetId}/watch`).set("Cookie", member).expect(200);
    await apply(member, confirmed).expect(200);
    expect((await details(targetId)).watchers?.map((person) => person.name)).toEqual([
      "Fremde Person",
      "Max Steiner",
    ]);
  });

  it("makes one task out of two, and „Rückgängig“ puts both back", async () => {
    // Minutes of an item that keeps its title come along.
    const [item] = (await details(targetId)).subtasks;
    await patch(t.app, `/api/subtasks/${item?.id ?? ""}`)
      .set("Cookie", member)
      .send({ minutes: 20 })
      .expect(200);
    const label = (
      (
        await post(t.app, "/api/labels")
          .set("Cookie", member)
          .send({ name: "Netzwerk", color: "blau" })
          .expect(201)
      ).body as { id: string }
    ).id;
    await patch(t.app, `/api/tasks/${sourceId}`)
      .set("Cookie", member)
      .send({ assigneeIds: [memberId], labelIds: [label] })
      .expect(200);
    const before = await details(targetId);
    const notifications = await t.prisma.notification.count();

    const response = await apply(member, confirmed).expect(200);
    const { task, undo: back } = response.body as MergeResult;
    expect(task).toMatchObject({
      id: targetId,
      title: confirmed.title,
      description: confirmed.description,
      priority: "HIGH",
      dueDate: "2026-12-04",
      assignees: [{ id: memberId }],
      labels: [{ id: label }],
    });
    expect(task.dueAt).not.toBeNull();
    expect(task.subtasks.map(({ title, done, minutes }) => ({ title, done, minutes }))).toEqual([
      { title: "Ersatzgerät aussuchen", done: false, minutes: 20 },
      { title: "Termin abstimmen", done: true, minutes: null },
    ]);
    // The source is done and in the archive; nobody is told about it.
    const source = await details(sourceId);
    expect(source.done).toBe(true);
    expect(source.archivedAt).not.toBeNull();
    expect(await t.prisma.notification.count()).toBe(notifications);
    // Each points to the other.
    expect(await comments(targetId)).toEqual([
      `Zusammengeführt mit „Termin für Router“ (/tasks/${sourceId})`,
    ]);
    expect(await comments(sourceId)).toEqual([
      "Am liebsten vor 10 Uhr.",
      `Zusammengeführt mit „${confirmed.title}“ (/tasks/${targetId})`,
    ]);
    // No AI call for the takeover.
    expect(model.requests).toEqual([]);

    const restored = (await undo(member, back).expect(200)).body as TaskDetails;
    expect(restored).toMatchObject({
      title: before.title,
      description: before.description,
      priority: before.priority,
      dueDate: before.dueDate,
      dueAt: before.dueAt,
      assignees: [],
      labels: [],
    });
    expect(restored.subtasks.map(({ title, done, minutes }) => ({ title, done, minutes }))).toEqual(
      [{ title: "Ersatzgerät aussuchen", done: false, minutes: 20 }],
    );
    const sourceAgain = await details(sourceId);
    expect(sourceAgain.done).toBe(false);
    expect(sourceAgain.archivedAt).toBeNull();
    expect(await comments(targetId)).toEqual([]);
    expect(await comments(sourceId)).toEqual(["Am liebsten vor 10 Uhr."]);
  });

  it("takes the earlier day, and on the same day a time before none", async () => {
    // The source is due a day earlier, at a time; the target on the day after, without one.
    await patch(t.app, `/api/tasks/${targetId}`)
      .set("Cookie", member)
      .send({ due: { date: "2026-12-05" } })
      .expect(200);
    await patch(t.app, `/api/tasks/${sourceId}`)
      .set("Cookie", member)
      .send({ due: { date: "2026-12-04", time: "23:30" } })
      .expect(200);
    const { task } = (await apply(member, confirmed).expect(200)).body as MergeResult;
    expect(task.dueDate).toBe("2026-12-04");
    expect(task.dueAt).not.toBeNull();
  });

  it("takes the start away when the earlier due date lies before it, and gives it back (A3)", async () => {
    // The target begins on 6 December; the source is due on the 4th.
    await patch(t.app, `/api/tasks/${targetId}`)
      .set("Cookie", member)
      .send({ start: "2026-12-06" })
      .expect(200);
    const { task, undo: back } = (await apply(member, confirmed).expect(200)).body as MergeResult;
    expect(task).toMatchObject({ dueDate: "2026-12-04", startDate: null });
    // "Rückgängig" brings the start back with the old due date.
    await undo(member, back).expect(200);
    expect(await details(targetId)).toMatchObject({
      dueDate: "2026-12-10",
      startDate: "2026-12-06",
    });
    // An undo that would put the start after the due date is refused.
    const { undo: again } = (await apply(member, confirmed).expect(200)).body as MergeResult;
    await undo(member, {
      ...again,
      target: { ...again.target, startDate: "2026-12-20" },
    }).expect(400);
  });

  it("goes back only for a merge of these two, a moment ago", async () => {
    const { undo: back } = (await apply(member, confirmed).expect(200)).body as MergeResult;
    // Another pair, never merged: its snapshot is refused.
    const other = await newTask(member, projectId, { title: "Drittes" });
    expect(codeOf(await undo(member, back, targetId, other).expect(409))).toBe("UNDO_TOO_LATE");
    // A time without a day is no state a task can have.
    await undo(member, {
      ...back,
      target: { ...back.target, dueDate: null, dueAt: "2026-12-10T09:00:00.000Z" },
    }).expect(400);
    // An hour later the way back is closed.
    await t.prisma.comment.updateMany({
      where: { id: { in: back.commentIds } },
      data: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });
    expect(codeOf(await undo(member, back).expect(409))).toBe("UNDO_TOO_LATE");
    expect((await details(sourceId)).done).toBe(true);
  });

  it("takes on only people who may see the target", async () => {
    const other = await newProject(member, "Zweites Projekt");
    const elsewhere = await newTask(member, other, { title: "Router woanders" });
    await share(other, "EDIT");
    await patch(t.app, `/api/tasks/${elsewhere}`)
      .set("Cookie", member)
      .send({ assigneeIds: [memberId, strangerId] })
      .expect(200);
    const { task } = (await apply(member, confirmed, targetId, elsewhere).expect(200))
      .body as MergeResult;
    expect(task.assignees.map((person) => person.id)).toEqual([memberId]);
  });

  it("checks what it takes over", async () => {
    await apply(member, { ...confirmed, title: " " }).expect(400);
    await apply(member, { ...confirmed, subtasks: [{ title: "", done: false }] }).expect(400);
    await undo(member, { target: {} }).expect(400);
    expect((await details(sourceId)).done).toBe(false);
  });
});

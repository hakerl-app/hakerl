import {
  type BoardInfo,
  type CreatedApiToken,
  FORM_REQUESTS_PER_DAY,
  FORM_REQUESTS_PER_MINUTE,
  FORM_TOKEN_PATTERN,
  type NotificationInfo,
  type ProjectFormInfo,
} from "@hakerl/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RuleRunsService } from "../src/automation/rule-runs.service.js";
import { createTestApp, del, get, patch, PASSWORD, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The form of a project (E5, spec 4.20, plan step 8): readers of the
// project read it, editors set it up and give it a new address. Anybody signed in fills it in
// through its address, only with a session, and learns nothing about the project.
// Cast: Anna owns "Onboarding", which Lena may read and Max may edit. Sara has no access to
// anything and fills the form in.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
let runs: RuleRunsService;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let home: string;
let columns: BoardInfo["columns"];
let label: string;
let other: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const code = (expected: string) => (response: { body: { code?: string } }) => {
  expect(response.body.code).toBe(expected);
};
const open = () => columns.find((column) => !column.done)!;
const second = () => columns.filter((column) => !column.done)[1]!;
const doneColumn = () => columns.find((column) => column.done)!;

const setup = (overrides: object = {}) => ({
  enabled: true,
  title: "IT-Anfrage",
  intro: "Was brauchst du?",
  askDescription: true,
  askDue: false,
  assigneeId: ids.lena,
  columnId: second().id,
  labelIds: [label],
  ...overrides,
});

async function save(
  overrides: object = {},
  who: Who = "anna",
): Promise<ProjectFormInfo & { token: string }> {
  const form = (await as(who).put(`/api/projects/${home}/form`, setup(overrides)).expect(200))
    .body as ProjectFormInfo;
  expect(form.token).toMatch(FORM_TOKEN_PATTERN);
  return { ...form, token: form.token ?? "" };
}

const send = (who: Who, token: string, body: object = { title: "Neuer Laptop" }) =>
  as(who).post(`/api/forms/${token}`, body);

/** The task a request became, as stored. */
async function madeOf(title: string) {
  return t.prisma.task.findFirstOrThrow({
    where: { title },
    include: {
      assignees: { select: { userId: true } },
      labels: { select: { labelId: true } },
      events: true,
    },
  });
}

beforeAll(async () => {
  t = await createTestApp();
  runs = t.app.get(RuleRunsService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  const names: Record<Who, string> = {
    anna: "Anna Kern",
    max: "Max Steiner",
    lena: "Lena Berg",
    sara: "Sara Vogel",
  };
  for (const who of Object.keys(names) as Who[]) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: names[who] })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  home = (
    await as("anna")
      .post("/api/projects", { name: "Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await as("anna")
    .put(`/api/projects/${home}/shares`, {
      users: [
        { userId: ids.lena, role: "READ" },
        { userId: ids.max, role: "EDIT" },
      ],
    })
    .expect(200);
  columns = ((await as("anna").get(`/api/projects/${home}/board`).expect(200)).body as BoardInfo)
    .columns;
  label = (await as("anna").post("/api/labels", { name: "Technik", color: "blau" }).expect(201))
    .body.id as string;
  other = (await as("anna").post("/api/labels", { name: "Kunde", color: "rot" }).expect(201)).body
    .id as string;
});

afterAll(async () => {
  await t.close();
});

describe("setting up the form of a project (E5)", () => {
  it("needs a sign-in, and a stranger finds no project", async () => {
    const { token } = await save();
    await get(t.app, `/api/projects/${home}/form`).expect(401);
    await put(t.app, `/api/projects/${home}/form`).send(setup()).expect(401);
    await post(t.app, `/api/projects/${home}/form/new-address`).expect(401);
    await get(t.app, `/api/forms/${token}`).expect(401);
    await post(t.app, `/api/forms/${token}`).send({ title: "X" }).expect(401);

    await as("sara").get(`/api/projects/${home}/form`).expect(404);
    await as("sara").put(`/api/projects/${home}/form`, setup()).expect(404);
    await as("sara").post(`/api/projects/${home}/form/new-address`).expect(404);
    const form = await t.prisma.projectForm.findUniqueOrThrow({ where: { projectId: home } });
    expect(form.token).toBe(token);
  });

  it("starts switched off without an address; the first save gives it one", async () => {
    expect((await as("anna").get(`/api/projects/${home}/form`).expect(200)).body).toEqual({
      enabled: false,
      token: null,
      title: "",
      intro: "",
      askDescription: true,
      askDue: false,
      assigneeId: null,
      columnId: null,
      labelIds: [],
    });
    const form = await save({ title: "  IT-Anfrage  ", intro: "  Was brauchst du?  " }, "max");
    expect(form).toEqual({
      enabled: true,
      token: expect.stringMatching(FORM_TOKEN_PATTERN) as string,
      title: "IT-Anfrage",
      intro: "Was brauchst du?",
      askDescription: true,
      askDue: false,
      assigneeId: ids.lena,
      columnId: second().id,
      labelIds: [label],
    });
    // Readers read it, address included: it is meant to be passed on.
    expect((await as("lena").get(`/api/projects/${home}/form`).expect(200)).body).toEqual(form);
    // A second save keeps the address.
    const again = await save({ enabled: false, labelIds: [] });
    expect(again).toMatchObject({ token: form.token, enabled: false, labelIds: [] });
    const stored = await t.prisma.projectForm.findUniqueOrThrow({ where: { projectId: home } });
    expect(stored.setUpById).toBe(ids.anna);
  });

  it("is set up only by editors, and only with what fits the project", async () => {
    await as("lena").put(`/api/projects/${home}/form`, setup()).expect(403);
    const put = (overrides: object) =>
      as("anna").put(`/api/projects/${home}/form`, setup(overrides));
    await put({ assigneeId: ids.sara }).expect(400).expect(code("ASSIGNEE_WITHOUT_ACCESS"));
    const foreign = (
      await as("max").post("/api/projects", { name: "Vertrieb", visibility: "PRIVATE" }).expect(201)
    ).body.id as string;
    const foreignColumn = (
      (await as("max").get(`/api/projects/${foreign}/board`).expect(200)).body as BoardInfo
    ).columns[0]!.id;
    await put({ columnId: foreignColumn }).expect(400).expect(code("UNKNOWN_COLUMN"));
    await put({ columnId: doneColumn().id }).expect(400).expect(code("FORM_DONE_COLUMN"));
    await put({ labelIds: ["00000000-0000-7000-8000-000000000000"] })
      .expect(400)
      .expect(code("UNKNOWN_LABEL"));
    await put({ labelIds: [label, label] }).expect(400);
    await put({ title: " " }).expect(400);
    await put({ title: "x".repeat(81) }).expect(400);
    await put({ intro: "x".repeat(501) }).expect(400);
    expect(await t.prisma.projectForm.count()).toBe(0);
    // Nobody named, no column: the owner gets the requests in the first open column.
    await put({ assigneeId: null, columnId: null }).expect(200);

    const inbox = (await as("anna").get("/api/inbox").expect(200)).body.id as string;
    await as("anna")
      .put(`/api/projects/${inbox}/form`, setup({ assigneeId: null, columnId: null, labelIds: [] }))
      .expect(400)
      .expect(code("INBOX_FIXED"));

    await as("anna").post(`/api/projects/${home}/archive`).expect(200);
    await put({}).expect(409).expect(code("PROJECT_ARCHIVED"));
  });

  it("gets a new address; the old one stops working at once", async () => {
    await as("anna").post(`/api/projects/${home}/form/new-address`).expect(404);
    const { token } = await save();
    await as("lena").post(`/api/projects/${home}/form/new-address`).expect(403);
    const renewed = (await as("max").post(`/api/projects/${home}/form/new-address`).expect(200))
      .body as ProjectFormInfo;
    expect(renewed.token).toMatch(FORM_TOKEN_PATTERN);
    expect(renewed.token).not.toBe(token);
    expect(renewed).toMatchObject({ enabled: true, title: "IT-Anfrage" });
    await as("sara").get(`/api/forms/${token}`).expect(404);
    await send("sara", token).expect(404);
    await as("sara").get(`/api/forms/${renewed.token}`).expect(200);
  });
});

describe("filling the form in (E5)", () => {
  it("works only with a session, not with an access token", async () => {
    const { token } = await save();
    const made = (
      await post(t.app, "/api/auth/tokens")
        .set("Cookie", cookies.sara)
        .send({ name: "Skript", readOnly: false, password: PASSWORD })
        .expect(201)
    ).body as CreatedApiToken;
    const server = request(t.app.getHttpServer());
    await server
      .get(`/api/forms/${token}`)
      .set("Authorization", `Bearer ${made.token}`)
      .expect(403)
      .expect(code("TOKEN_NOT_ALLOWED"));
    await server
      .post(`/api/forms/${token}`)
      .set("Authorization", `Bearer ${made.token}`)
      .send({ title: "Über das Skript" })
      .expect(403)
      .expect(code("TOKEN_NOT_ALLOWED"));
    expect(await t.prisma.task.count({ where: { title: "Über das Skript" } })).toBe(0);
  });

  it("lets a stranger send a request and shows them nothing of the project", async () => {
    const { token } = await save({ askDue: true });
    const seen = await as("sara").get(`/api/forms/${token}`).expect(200);
    expect(seen.body).toEqual({
      title: "IT-Anfrage",
      intro: "Was brauchst du?",
      askDescription: true,
      askDue: true,
    });

    const answer = await send("sara", token, {
      title: "  Neuer Laptop  ",
      description: "Der alte ist zu langsam.",
      due: "2027-01-15",
    }).expect(201);
    expect(answer.body).toEqual({ title: "Neuer Laptop", createdAt: expect.any(String) as string });
    const body = JSON.stringify([seen.body, answer.body]);
    for (const hidden of [
      "Onboarding",
      home,
      columns[1]!.name,
      "Lena",
      ids.lena,
      label,
      "Technik",
    ]) {
      expect(body).not.toContain(hidden);
    }

    const task = await madeOf("Neuer Laptop");
    expect(task).toMatchObject({
      projectId: home,
      columnId: second().id,
      creatorId: ids.sara,
      description: "Der alte ist zu langsam.",
      done: false,
    });
    expect(task.dueDate?.toISOString().slice(0, 10)).toBe("2027-01-15");
    expect(task.dueAt).toBeNull();
    expect(task.assignees).toEqual([{ userId: ids.lena }]);
    expect(task.labels).toEqual([{ labelId: label }]);
    expect(task.events).toHaveLength(1);
    expect(task.events[0]).toMatchObject({
      kind: "CREATED",
      actorId: ids.sara,
      via: { kind: "FORM", name: "IT-Anfrage", projectId: home },
    });
    const request = await t.prisma.formRequest.findFirstOrThrow();
    expect(request).toMatchObject({ userId: ids.sara, taskId: task.id });

    // Sara made it, but sees neither task nor project.
    await as("sara").get(`/api/tasks/${task.id}`).expect(404);
    await as("sara").get(`/api/projects/${home}`).expect(404);
    await as("sara").get(`/api/projects/${home}/board`).expect(404);
    await as("sara").get(`/api/tasks/${task.id}/history`).expect(404);
    expect((await as("sara").get("/api/projects").expect(200)).body).toEqual([]);
    expect((await as("sara").get("/api/notifications").expect(200)).body).toEqual([]);
    // Anna's board has it, and its history says it came through the form.
    const history = await as("anna").get(`/api/tasks/${task.id}/history`).expect(200);
    expect(history.body.entries).toMatchObject([
      { kind: "CREATED", actor: { id: ids.sara }, via: { kind: "FORM", name: "IT-Anfrage" } },
    ]);
  });

  it("takes only what the form asks for", async () => {
    const { token } = await save({ askDescription: false, askDue: false });
    await send("sara", token, {
      title: "Nur der Titel",
      description: "Bleibt draußen",
      due: "2027-01-15",
    }).expect(201);
    const task = await madeOf("Nur der Titel");
    expect(task.description).toBe("");
    expect(task.dueDate).toBeNull();
    await send("sara", token, { title: " " }).expect(400);
    await send("sara", token, { title: "X", due: "morgen" }).expect(400);
    await send("sara", token, { title: "X", projectId: home }).expect(400);
  });

  it("answers 404 for every hidden form, always the same way", async () => {
    const { token } = await save();
    const hidden = async (address: string) => {
      for (const response of [
        await as("sara").get(`/api/forms/${address}`),
        await send("sara", address),
        // Those with access to the project do not learn more.
        await as("anna").get(`/api/forms/${address}`),
      ]) {
        expect(response.status).toBe(404);
        expect(response.body).toMatchObject({ code: "NOT_FOUND", message: "Form not found" });
      }
    };
    await hidden("A".repeat(32));
    await hidden("kurz");
    await hidden(`${token}x`);

    await save({ enabled: false });
    await hidden(token);
    await save({ enabled: true });
    await as("sara").get(`/api/forms/${token}`).expect(200);

    await as("anna").post(`/api/projects/${home}/archive`).expect(200);
    await hidden(token);
    await as("anna").post(`/api/projects/${home}/restore`).expect(200);
    await as("sara").get(`/api/forms/${token}`).expect(200);

    await t.prisma.project.update({ where: { id: home }, data: { deletedAt: new Date() } });
    await hidden(token);
    expect(await t.prisma.task.count()).toBe(0);
  });

  it("sends at most 5 requests per person and minute, 50 per form and day", async () => {
    const { token } = await save();
    for (let i = 1; i <= FORM_REQUESTS_PER_MINUTE; i += 1) {
      await send("sara", token, { title: `Anfrage ${i}` }).expect(201);
    }
    await send("sara", token, { title: "Eine zu viel" })
      .expect(429)
      .expect(code("TOO_MANY_REQUESTS"));
    expect(await t.prisma.task.count({ where: { title: "Eine zu viel" } })).toBe(0);
    // Others still may.
    await send("max", token, { title: "Von Max" }).expect(201);
    // A minute later Sara may again.
    await t.prisma.formRequest.updateMany({
      where: { userId: ids.sara },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
    await send("sara", token, { title: "Später" }).expect(201);

    // The form takes 50 a day, from everybody together.
    const form = await t.prisma.projectForm.findUniqueOrThrow({ where: { projectId: home } });
    const sent = await t.prisma.formRequest.count({ where: { formId: form.id } });
    await t.prisma.formRequest.createMany({
      data: Array.from({ length: FORM_REQUESTS_PER_DAY - sent }, () => ({
        formId: form.id,
        userId: ids.anna,
        createdAt: new Date(Date.now() - 3_600_000),
      })),
    });
    await send("lena", token, { title: "Heute nicht mehr" })
      .expect(429)
      .expect(code("TOO_MANY_REQUESTS"));
    // A day later the old ones no longer count.
    await t.prisma.formRequest.updateMany({
      where: { formId: form.id },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    await send("lena", token, { title: "Morgen wieder" }).expect(201);
  });

  it("keeps to 5 per person and minute also for requests to two forms at the same moment", async () => {
    const { token } = await save();
    const second = (
      await as("max")
        .post("/api/projects", { name: "Werkstatt", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    const secondForm = (
      await as("max")
        .put(
          `/api/projects/${second}/form`,
          setup({ assigneeId: null, columnId: null, labelIds: [] }),
        )
        .expect(200)
    ).body as ProjectFormInfo;
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        send("sara", index % 2 === 0 ? token : (secondForm.token ?? ""), {
          title: `Gleichzeitig ${String(index)}`,
        }),
      ),
    );
    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(
      FORM_REQUESTS_PER_MINUTE,
    );
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(
      8 - FORM_REQUESTS_PER_MINUTE,
    );
    expect(await t.prisma.formRequest.count({ where: { userId: ids.sara } })).toBe(
      FORM_REQUESTS_PER_MINUTE,
    );
  });

  it("gives the request to the owner when the person of the form has no access", async () => {
    const { token } = await save();
    await as("anna")
      .put(`/api/projects/${home}/shares`, { users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    await send("sara", token, { title: "Ohne Lena" }).expect(201);
    expect((await madeOf("Ohne Lena")).assignees).toEqual([{ userId: ids.anna }]);
    // Named nobody: the owner as well.
    await save({ assigneeId: null });
    await send("sara", token, { title: "Ohne Namen" }).expect(201);
    expect((await madeOf("Ohne Namen")).assignees).toEqual([{ userId: ids.anna }]);
  });

  it("tells the person who gets the request", async () => {
    const { token } = await save();
    await send("sara", token, { title: "Bitte melden" }).expect(201);
    const task = await madeOf("Bitte melden");
    const assigned = async (who: Who) =>
      ((await as(who).get("/api/notifications").expect(200)).body as NotificationInfo[]).filter(
        (notification) => notification.type === "ASSIGNED",
      );
    expect(await assigned("lena")).toMatchObject([
      { taskId: task.id, title: "Bitte melden", actor: { id: ids.sara } },
    ]);
    expect(await assigned("anna")).toEqual([]);
  });

  it("puts the request into the first open column when its column is gone or done", async () => {
    const { token } = await save({ columnId: second().id, labelIds: [label, other] });
    await as("anna").patch(`/api/columns/${second().id}`, { done: true }).expect(200);
    await send("sara", token, { title: "Spalte erledigt" }).expect(201);
    expect((await madeOf("Spalte erledigt")).columnId).toBe(open().id);
    expect((await madeOf("Spalte erledigt")).done).toBe(false);

    await as("anna").patch(`/api/columns/${doneColumn().id}`, { done: true }).expect(200);
    await t.prisma.task.deleteMany({ where: { columnId: second().id } });
    await as("anna").del(`/api/columns/${second().id}`).expect(200);
    const form = await t.prisma.projectForm.findUniqueOrThrow({ where: { projectId: home } });
    expect(form.columnId).toBeNull();
    // A deleted label is left out.
    await t.prisma.label.delete({ where: { id: other } });
    await send("sara", token, { title: "Spalte weg" }).expect(201);
    const task = await madeOf("Spalte weg");
    expect(task.columnId).toBe(open().id);
    expect(task.labels).toEqual([{ labelId: label }]);
  });

  it("sets off the rules for new tasks, acting as the person who set the form up", async () => {
    await as("anna")
      .post(`/api/projects/${home}/rules`, {
        name: "Anfragen dringend",
        trigger: { kind: "TASK_CREATED" },
        actions: [{ kind: "SET_PRIORITY", priority: "HIGH" }],
      })
      .expect(201);
    const { token } = await save({}, "max");
    await send("sara", token, { title: "Mit Regel" }).expect(201);
    const run = await t.prisma.ruleRun.findFirstOrThrow();
    expect(run).toMatchObject({ actorId: ids.max, depth: 1 });
    expect(await runs.run()).toEqual({ ran: 1, left: 0 });
    const task = await madeOf("Mit Regel");
    expect(task.priority).toBe("HIGH");
    expect(task.events.find((event) => event.field === "priority")).toMatchObject({
      actorId: ids.max,
      via: { kind: "RULE", name: "Anfragen dringend" },
    });

    // Max may not edit any more: the rule does not run, and says why.
    await as("anna")
      .put(`/api/projects/${home}/shares`, { users: [{ userId: ids.max, role: "READ" }] })
      .expect(200);
    await send("sara", token, { title: "Ohne Recht" }).expect(201);
    await runs.run();
    expect((await madeOf("Ohne Recht")).priority).toBe("NONE");
    const rule = await t.prisma.projectRule.findFirstOrThrow();
    expect(rule.lastError).toEqual({ kind: null, reason: "NO_RIGHT" });
  });
});

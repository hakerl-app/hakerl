import {
  type BoardInfo,
  type ProjectRuleInfo,
  RULE_RUNS_PER_MINUTE,
  type TaskDetails,
  type TaskHistoryPage,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { RuleRunsService } from "../src/automation/rule-runs.service.js";
import { LiveEventsService } from "../src/live/live-events.service.js";
import { createTestApp, del, get, PASSWORD, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Rules at work (E3, spec 4.20, plan step 6): a change of a task notes
// the rules it sets off in the same transaction; the job "rule-runs" carries them out a moment
// later as the person who made the change, never with more rights. Chains end.
// Cast: Anna owns "Onboarding" (the home project), which Lena may read and Max may edit. Max
// owns "Vertrieb", which Paul may edit; Paul has no role in "Onboarding". Sara has no access to
// anything. Chef is the admin.

type Who = "anna" | "max" | "lena" | "paul" | "sara" | "chef";

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

let t: TestApp;
let runs: RuleRunsService;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"home" | "sales", string>;
let columns: BoardInfo["columns"];
let taskId: string;
const labels = {} as Record<"urgent" | "customer" | "third", string>;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const details = async (id = taskId) =>
  (await as("anna").get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;
const change = (who: Who, body: object, id = taskId) =>
  as(who).patch(`/api/tasks/${id}`, body).expect(200);
const history = async (who: Who = "anna", id = taskId) =>
  ((await as(who).get(`/api/tasks/${id}/history`).expect(200)).body as TaskHistoryPage).entries;
const newTask = async (who: Who, body: object = {}) =>
  (
    await as(who)
      .post(`/api/projects/${projects.home}/tasks`, { title: "Zugang einrichten", ...body })
      .expect(201)
  ).body.id as string;

async function rule(body: object, who: Who = "anna", projectId = projects.home) {
  const list = (
    await as(who)
      .post(`/api/projects/${projectId}/rules`, { name: "Regel", ...body })
      .expect(201)
  ).body as ProjectRuleInfo[];
  return list.at(-1)!.id;
}
const lastError = async (id: string) =>
  (await t.prisma.projectRule.findUniqueOrThrow({ where: { id } })).lastError;

async function project(owner: Who, name: string, shares: [Who, "READ" | "EDIT"][]) {
  const id = (await as(owner).post("/api/projects", { name, visibility: "PRIVATE" }).expect(201))
    .body.id as string;
  await as(owner)
    .put(`/api/projects/${id}/shares`, {
      users: shares.map(([who, role]) => ({ userId: ids[who], role })),
    })
    .expect(200);
  return id;
}

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp();
  runs = t.app.get(RuleRunsService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  const names: Record<Who, string> = {
    anna: "Anna Kern",
    max: "Max Steiner",
    lena: "Lena Berg",
    paul: "Paul Huber",
    sara: "Sara Vogel",
    chef: "Chef",
  };
  for (const who of Object.keys(names) as Who[]) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: names[who],
        ...(who === "chef" ? { role: "ADMIN" as const } : {}),
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projects.home = await project("anna", "Onboarding", [
    ["lena", "READ"],
    ["max", "EDIT"],
  ]);
  projects.sales = await project("max", "Vertrieb", [["paul", "EDIT"]]);
  columns = (
    (await as("anna").get(`/api/projects/${projects.home}/board`).expect(200)).body as BoardInfo
  ).columns;
  taskId = await newTask("anna", { title: "Router tauschen" });
  for (const [key, name] of [
    ["urgent", "Dringend"],
    ["customer", "Kunde"],
    ["third", "Rückruf"],
  ] as const) {
    labels[key] = (await as("anna").post("/api/labels", { name, color: "rot" }).expect(201)).body
      .id as string;
  }
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

describe("triggers (E3)", () => {
  it("each trigger sets its rule off, and only its own", async () => {
    const make = async (trigger: object, body: string) =>
      rule({ trigger, actions: [{ kind: "COMMENT", body }] });
    await make({ kind: "LABEL_ADDED", labelId: labels.urgent }, "label");
    await make({ kind: "ASSIGNED", userId: ids.max }, "max");
    await make({ kind: "ASSIGNED", userId: null }, "anybody");
    await make({ kind: "MOVED_TO_COLUMN", columnId: columns[1]!.id }, "column");
    await make({ kind: "CHECKED_OFF" }, "done");
    await make({ kind: "PRIORITY_SET", priority: "HIGH" }, "high");
    const comments = async () =>
      (await t.prisma.comment.findMany({ where: { taskId }, orderBy: { createdAt: "asc" } })).map(
        (comment) => comment.body,
      );

    // Nothing yet: no rule for a change that does not fit.
    await change("anna", { labelIds: [labels.customer], priority: "LOW" });
    await change("anna", { assigneeIds: [ids.anna] });
    expect(await runs.run()).toEqual({ ran: 1, left: 0 });
    expect(await comments()).toEqual(["anybody"]);

    await change("anna", { labelIds: [labels.customer, labels.urgent] });
    await runs.run();
    await change("anna", { assigneeIds: [ids.anna, ids.max] });
    await runs.run();
    await change("anna", { columnId: columns[1]!.id });
    await runs.run();
    await change("anna", { priority: "HIGH" });
    await runs.run();
    await change("anna", { done: true });
    await runs.run();
    expect(await comments()).toEqual([
      "anybody",
      "label",
      // Both rules for people, in their order.
      "max",
      "anybody",
      "column",
      "high",
      "done",
    ]);
    // A card that goes to the done column by a check-off is "checked off", not "moved".
    const doneColumn = columns.find((column) => column.done)!;
    await make({ kind: "MOVED_TO_COLUMN", columnId: doneColumn.id }, "done column");
    await change("anna", { done: false });
    await change("anna", { done: true });
    await runs.run();
    expect((await comments()).filter((body) => body === "done column")).toEqual([]);
  });

  it("a new task sets off 'created', and the labels, people and priority it starts with", async () => {
    await rule({ trigger: { kind: "TASK_CREATED" }, actions: [{ kind: "SET_DUE", days: 2 }] });
    await rule({
      trigger: { kind: "ASSIGNED", userId: ids.max },
      actions: [{ kind: "ADD_LABEL", labelId: labels.customer }],
    });
    await rule({
      trigger: { kind: "PRIORITY_SET", priority: "HIGH" },
      actions: [{ kind: "ADD_LABEL", labelId: labels.urgent }],
    });
    const id = await newTask("max", { assigneeIds: [ids.max], priority: "HIGH" });
    // Not before the job: the rules run a moment after the change.
    expect((await details(id)).dueDate).toBeNull();
    expect(await runs.run()).toEqual({ ran: 3, left: 0 });
    const task = await details(id);
    expect(task.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(task.labels.map((entry) => entry.id).sort()).toEqual(
      [labels.customer, labels.urgent].sort(),
    );
    // A new task with no priority does not set off "priority none" (every task starts so).
    await rule({
      trigger: { kind: "PRIORITY_SET", priority: "NONE" },
      actions: [{ kind: "COMMENT", body: "keine" }],
    });
    const plain = await newTask("anna");
    await runs.run();
    expect(await t.prisma.comment.count({ where: { taskId: plain } })).toBe(0);
  });

  it("reads the task anew: gone, moved or the change taken back means nothing happens", async () => {
    const id = await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.urgent },
      actions: [{ kind: "SET_PRIORITY", priority: "HIGH" }],
    });
    // Taken back before the job ran.
    await change("anna", { labelIds: [labels.urgent] });
    await change("anna", { labelIds: [] });
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    expect((await details()).priority).toBe("NONE");
    // In the trash meanwhile.
    await change("anna", { labelIds: [labels.urgent] });
    await as("anna").del(`/api/tasks/${taskId}`).expect(204);
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    // Switched off meanwhile.
    const other = await newTask("anna");
    await change("anna", { labelIds: [labels.urgent] }, other);
    await as("anna").patch(`/api/rules/${id}`, { enabled: false }).expect(200);
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    // Off: not even noted.
    await change("anna", { labelIds: [] }, other);
    await change("anna", { labelIds: [labels.urgent] }, other);
    expect(await t.prisma.ruleRun.count({ where: { doneAt: null } })).toBe(0);
    // None of this is a fault of the rule.
    expect(await lastError(id)).toBeNull();
  });

  it("rests in an archived project, and is gone with its task", async () => {
    await rule({
      trigger: { kind: "PRIORITY_SET", priority: "HIGH" },
      actions: [{ kind: "COMMENT", body: "hoch" }],
    });
    await change("anna", { priority: "HIGH" });
    await as("anna").post(`/api/projects/${projects.home}/archive`).expect(200);
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    expect(await t.prisma.comment.count()).toBe(0);
  });
});

describe("as the person whose change set the rule off", () => {
  it("acts as that person, with the history naming the rule", async () => {
    await rule({
      name: "Dringend nach oben",
      trigger: { kind: "LABEL_ADDED", labelId: labels.urgent },
      actions: [
        { kind: "SET_PRIORITY", priority: "HIGH" },
        { kind: "COMMENT", body: "Bitte heute." },
      ],
    });
    // Max set the priority by hand a moment before: the rule's entry does not fold into it.
    await change("max", { priority: "LOW" });
    await change("max", { labelIds: [labels.urgent] });
    await runs.run();
    const comment = await t.prisma.comment.findFirstOrThrow({ where: { taskId } });
    expect(comment).toMatchObject({ authorId: ids.max, body: "Bitte heute." });
    const entries = (await history()).filter((entry) => entry.field === "priority");
    expect(entries.map((entry) => [entry.after, entry.via])).toEqual([
      ["HIGH", { kind: "RULE", name: "Dringend nach oben" }],
      ["LOW", null],
    ]);
    expect(entries[0]!.actor?.id).toBe(ids.max);
  });

  it("a button sets rules off as the person who pressed it", async () => {
    const button = (
      await as("anna")
        .post(`/api/projects/${projects.home}/buttons`, {
          name: "Eskalieren",
          steps: [{ kind: "ADD_LABEL", labelId: labels.urgent }],
        })
        .expect(201)
    ).body.at(-1).id as string;
    await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.urgent },
      actions: [{ kind: "ASSIGN", userId: ids.anna }],
    });
    await as("max").post(`/api/tasks/${taskId}/buttons/${button}/run`).expect(200);
    await runs.run();
    expect((await details()).assignees.map((person) => person.id)).toEqual([ids.anna]);
    const run = await t.prisma.ruleRun.findFirstOrThrow();
    expect(run).toMatchObject({ actorId: ids.max, depth: 1, ran: true });
  });

  it("names a left-out action and a person without the right, and clears that after a full run", async () => {
    const id = await rule({
      trigger: { kind: "PRIORITY_SET", priority: "HIGH" },
      actions: [
        { kind: "ASSIGN", userId: ids.lena },
        { kind: "COMMENT", body: "Hoch!" },
      ],
    });
    // Lena loses her access: she cannot be made responsible any more; the comment is written.
    await as("anna")
      .put(`/api/projects/${projects.home}/shares`, { users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    await change("max", { priority: "HIGH" });
    await runs.run();
    expect(await lastError(id)).toEqual({ kind: "ASSIGN", reason: "ASSIGNEE_WITHOUT_ACCESS" });
    expect(await t.prisma.comment.count({ where: { taskId } })).toBe(1);
    expect((await details()).assignees).toEqual([]);

    // Max loses his share before the job runs: the rule does nothing in his name.
    await change("max", { priority: "LOW" });
    await change("max", { priority: "HIGH" });
    await as("anna").put(`/api/projects/${projects.home}/shares`, { users: [] }).expect(200);
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    expect(await lastError(id)).toEqual({ kind: null, reason: "NO_RIGHT" });
    expect(await t.prisma.comment.count({ where: { taskId } })).toBe(1);

    // A full run clears the note.
    await as("anna")
      .patch(`/api/rules/${id}`, { actions: [{ kind: "COMMENT", body: "Hoch!" }] })
      .expect(200);
    await change("anna", { priority: "LOW" });
    await change("anna", { priority: "HIGH" });
    await t.prisma.projectRule.update({
      where: { id },
      data: { lastError: { kind: null, reason: "NO_RIGHT" }, lastErrorAt: new Date() },
    });
    await runs.run();
    expect(await lastError(id)).toBeNull();
  });

  it("a change through a further project (A17) by somebody without a role at home sets nothing off", async () => {
    const id = await rule({
      trigger: { kind: "PRIORITY_SET", priority: "HIGH" },
      actions: [{ kind: "COMMENT", body: "Hoch!" }],
    });
    // Max, who edits both, puts the task into "Vertrieb" as well, where Paul edits it.
    await as("max")
      .post(`/api/tasks/${taskId}/projects`, { projectId: projects.sales })
      .expect(201);
    await change("paul", { priority: "HIGH" });
    // The settings hear of the fault, though no task changed.
    const hint = vi.spyOn(t.app.get(LiveEventsService), "project");
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    expect(hint).toHaveBeenCalledWith(projects.home);
    hint.mockRestore();
    expect(await t.prisma.comment.count()).toBe(0);
    expect(await lastError(id)).toEqual({ kind: null, reason: "NO_RIGHT" });
    // Rules of the further project do not count for the task.
    await rule(
      {
        trigger: { kind: "PRIORITY_SET", priority: "LOW" },
        actions: [{ kind: "COMMENT", body: "x" }],
      },
      "max",
      projects.sales,
    );
    await change("max", { priority: "LOW" });
    expect(await t.prisma.ruleRun.count({ where: { doneAt: null } })).toBe(0);
  });
});

describe("chains (E3)", () => {
  it("end after depth 3", async () => {
    await rule({
      trigger: { kind: "TASK_CREATED" },
      actions: [{ kind: "ADD_LABEL", labelId: labels.urgent }],
    });
    await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.urgent },
      actions: [{ kind: "ADD_LABEL", labelId: labels.customer }],
    });
    await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.customer },
      actions: [{ kind: "ADD_LABEL", labelId: labels.third }],
    });
    await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.third },
      actions: [{ kind: "SET_PRIORITY", priority: "HIGH" }],
    });
    const id = await newTask("anna");
    expect(await runs.run()).toEqual({ ran: 3, left: 0 });
    const task = await details(id);
    expect(task.labels).toHaveLength(3);
    // The fourth rule would be depth 4.
    expect(task.priority).toBe("NONE");
    const depths = (await t.prisma.ruleRun.findMany({ where: { taskId: id } })).map(
      (row) => row.depth,
    );
    expect(depths.sort()).toEqual([1, 2, 3]);
    // One chain.
    expect(new Set((await t.prisma.ruleRun.findMany()).map((row) => row.chain)).size).toBe(1);
  });

  it("run each rule once per chain and task", async () => {
    // Two rules that would set each other off for ever.
    await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.urgent },
      actions: [
        { kind: "ADD_LABEL", labelId: labels.customer },
        { kind: "REMOVE_LABEL", labelId: labels.urgent },
      ],
    });
    await rule({
      trigger: { kind: "LABEL_ADDED", labelId: labels.customer },
      actions: [
        { kind: "ADD_LABEL", labelId: labels.urgent },
        { kind: "REMOVE_LABEL", labelId: labels.customer },
      ],
    });
    await change("anna", { labelIds: [labels.urgent] });
    expect(await runs.run()).toEqual({ ran: 2, left: 0 });
    expect((await details()).labels.map((entry) => entry.id)).toEqual([labels.urgent]);
    expect(await t.prisma.ruleRun.count()).toBe(2);
    // A new change by hand is a new chain.
    await change("anna", { labelIds: [] });
    await change("anna", { labelIds: [labels.urgent] });
    expect(await runs.run()).toEqual({ ran: 2, left: 0 });
  });

  it("brake: at most so many runs per task and minute", async () => {
    const id = await rule({
      trigger: { kind: "PRIORITY_SET", priority: "HIGH" },
      actions: [{ kind: "COMMENT", body: "Hoch!" }],
    });
    const now = new Date();
    await t.prisma.ruleRun.createMany({
      data: Array.from({ length: RULE_RUNS_PER_MINUTE }, (_, index) => ({
        ruleId: id,
        taskId,
        actorId: ids.anna,
        chain: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        depth: 1,
        doneAt: now,
        ran: true,
      })),
    });
    await change("anna", { priority: "HIGH" });
    expect(await runs.run()).toEqual({ ran: 0, left: 1 });
    expect(await lastError(id)).toEqual({ kind: null, reason: "TOO_OFTEN" });
    expect(await t.prisma.comment.count()).toBe(0);
  });
});

describe("what a rule does reaches the others", () => {
  it("live hints and webhooks, as for a change by hand", async () => {
    await put(t.app, "/api/system/webhooks")
      .set("Cookie", cookies.chef)
      .send({ enabled: true, internalHosts: [] })
      .expect(200);
    const hook = (
      await as("anna")
        .post("/api/webhooks", {
          url: "https://hooks.example.com/hakerl/abcd",
          projectId: projects.home,
          events: ["task.done"],
          password: PASSWORD,
        })
        .expect(201)
    ).body.id as string;
    await rule({
      trigger: { kind: "PRIORITY_SET", priority: "HIGH" },
      actions: [{ kind: "CHECK_OFF" }],
    });
    const live = t.app.get(LiveEventsService);
    const hint = vi.spyOn(live, "project");
    await change("max", { priority: "HIGH" });
    hint.mockClear();
    await runs.run();
    expect((await details()).done).toBe(true);
    expect(hint).toHaveBeenCalledWith(projects.home, expect.arrayContaining([taskId]));
    hint.mockRestore();
    const delivery = await t.prisma.webhookDelivery.findFirstOrThrow({
      where: { webhookId: hook },
    });
    expect(delivery).toMatchObject({ event: "task.done", taskId, actorId: ids.max });
  });
});

describe("not set off", () => {
  it("by putting all done tasks aside", async () => {
    await rule({ trigger: { kind: "CHECKED_OFF" }, actions: [{ kind: "COMMENT", body: "x" }] });
    await t.prisma.task.update({ where: { id: taskId }, data: { done: true, doneAt: new Date() } });
    await as("anna").post(`/api/projects/${projects.home}/archive-done`).expect(200);
    expect(await t.prisma.ruleRun.count()).toBe(0);
  });
});

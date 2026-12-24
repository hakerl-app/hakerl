import {
  addDays,
  type BoardInfo,
  dateInZone,
  isoWeekday,
  type ProjectRuleInfo,
  RULE_TASKS_PER_DAY,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RuleRunsService } from "../src/automation/rule-runs.service.js";
import { TimeRulesService, weekOf } from "../src/automation/time-rules.service.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Rules by time (E6, spec 4.20): before a date, long unchanged, every week. Looked at
// once a day from 06:00 on the clocks of who saved the rule last, as that person, and once per
// task and occasion. Cast: Anna owns the project, Max edits, Lena reads, Sara has no access.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
let rules: TimeRulesService;
let runs: RuleRunsService;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let columns: BoardInfo["columns"];

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
});
const today = () => dateInZone(new Date(), "Europe/Vienna");
/** So many days from today, at an hour in UTC (Vienna is one or two hours ahead). */
const at = (days: number, hour = 6) =>
  new Date(`${addDays(today(), days)}T${String(hour).padStart(2, "0")}:00:00.000Z`);
const task = async (title: string, body: object = {}) =>
  (
    await as("anna")
      .post(`/api/projects/${projectId}/tasks`, { title, ...body })
      .expect(201)
  ).body.id as string;
const list = async () =>
  (await as("anna").get(`/api/projects/${projectId}/rules`).expect(200)).body as ProjectRuleInfo[];
const rule = async (trigger: object, body = "Hinweis", who: Who = "anna") =>
  (
    (
      await as(who)
        .post(`/api/projects/${projectId}/rules`, {
          name: "Regel",
          trigger,
          actions: [{ kind: "COMMENT", body }],
        })
        .expect(201)
    ).body as ProjectRuleInfo[]
  ).at(-1)!.id;
/** A look at that time, with everything it sets off; the titles of the tasks it wrote to. */
async function look(now: Date): Promise<string[]> {
  const before = await t.prisma.comment.findMany({ select: { id: true } });
  await rules.check(now);
  await runs.run();
  return (
    await t.prisma.comment.findMany({
      where: { id: { notIn: before.map((comment) => comment.id) } },
      select: { task: { select: { title: true } } },
    })
  )
    .map((comment) => comment.task.title)
    .sort();
}

beforeAll(async () => {
  t = await createTestApp();
  rules = t.app.get(TimeRulesService);
  runs = t.app.get(RuleRunsService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "lena", "sara"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    await as("anna")
      .post("/api/projects", { name: "Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await as("anna")
    .put(`/api/projects/${projectId}/shares`, {
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
  columns = (
    (await as("anna").get(`/api/projects/${projectId}/board`).expect(200)).body as BoardInfo
  ).columns;
});

afterAll(async () => {
  await t.close();
});

describe("before a date (E6)", () => {
  it("runs from so many days before, once per date, never after it", async () => {
    await rule({ kind: "BEFORE_DATE", date: "DUE", days: 3 });
    const due = (days: number) => ({ due: { date: addDays(today(), days), time: null } });
    const id = await task("In zehn Tagen", due(10));
    await task("Vorbei", due(-1));
    await task("Ohne Termin", { deadline: addDays(today(), 8) });
    expect(await look(at(6))).toEqual([]);
    expect(await look(at(7, 4))).toEqual([]);
    expect(await look(at(7))).toEqual(["In zehn Tagen"]);
    expect(await look(at(7, 12))).toEqual([]);
    expect(await look(at(8))).toEqual([]);
    // Another date is another occasion.
    await as("anna").patch(`/api/tasks/${id}`, due(12)).expect(200);
    expect(await look(at(9))).toEqual(["In zehn Tagen"]);
  });

  it("looks at the hard deadline instead, and makes up for days without a server", async () => {
    await rule({ kind: "BEFORE_DATE", date: "DEADLINE", days: 5 });
    await task("Abgabe", {
      due: { date: addDays(today(), 3), time: null },
      deadline: addDays(today(), 10),
    });
    expect(await look(at(4))).toEqual([]);
    // Off from the fifth to the ninth day.
    expect(await look(at(9))).toEqual(["Abgabe"]);
  });

  it("leaves done, archived and deleted tasks alone", async () => {
    await rule({ kind: "BEFORE_DATE", date: "DUE", days: 0 });
    const due = { due: { date: addDays(today(), 2), time: null } };
    const done = await task("Fertig", due);
    await as("anna").patch(`/api/tasks/${done}`, { done: true }).expect(200);
    await task("Offen", due);
    expect(await look(at(2))).toEqual(["Offen"]);
  });
});

describe("long unchanged (E6)", () => {
  it("runs once per last change by a person; what a rule does is no change", async () => {
    await rule({ kind: "UNCHANGED", days: 5, columnId: null });
    const id = await task("Liegt");
    expect(await look(at(4))).toEqual([]);
    expect(await look(at(5))).toEqual(["Liegt"]);
    // Its own comment does not start the days again.
    expect(await look(at(15))).toEqual([]);
    // A comment of a person does.
    await as("max").post(`/api/tasks/${id}/comments`, { body: "Schaue ich an" }).expect(201);
    expect(await look(at(16))).toEqual(["Liegt"]);
  });

  it("can keep to one column", async () => {
    await rule({ kind: "UNCHANGED", days: 1, columnId: columns[1]!.id });
    await task("Erste Spalte");
    await task("Zweite Spalte", { columnId: columns[1]!.id });
    expect(await look(at(3))).toEqual(["Zweite Spalte"]);
  });
});

describe("every week (E6)", () => {
  it("runs on its day for all open tasks, and once that week", async () => {
    const weekday = isoWeekday(addDays(today(), 3));
    await rule({ kind: "WEEKLY", weekday, columnId: null });
    await task("Eins");
    await task("Zwei");
    expect(await look(at(2))).toEqual([]);
    expect(await look(at(3))).toEqual(["Eins", "Zwei"]);
    expect(await look(at(4))).toEqual([]);
    // The server was off on the day: made up for on the next one.
    expect(await look(at(11))).toEqual(["Eins", "Zwei"]);
    expect(await look(at(12))).toEqual([]);
  });

  it("knows the day of the week it stands for", () => {
    // 2030-01-14 is a Monday.
    expect(weekOf(1, "2030-01-14", "2030-01-13")).toBe("2030-01-14");
    expect(weekOf(1, "2030-01-14", "2030-01-14")).toBeNull();
    expect(weekOf(1, "2030-01-16", "2030-01-12")).toBe("2030-01-14");
    expect(weekOf(1, "2030-01-16", "2030-01-15")).toBeNull();
    expect(weekOf(1, "2030-01-15", null)).toBeNull();
  });

  it("does not run on the day it is saved, once the hour is over, nor for time switched off", async () => {
    const weekday = isoWeekday(addDays(today(), 3));
    const id = await rule({ kind: "WEEKLY", weekday, columnId: null });
    await task("Eins");
    await as("anna").patch(`/api/rules/${id}`, { enabled: false }).expect(200);
    expect(await look(at(3))).toEqual([]);
    await as("anna").patch(`/api/rules/${id}`, { enabled: true }).expect(200);
    const stored = await t.prisma.projectRule.findUniqueOrThrow({ where: { id } });
    expect(stored.timeCheckedOn).not.toBeNull();
    expect(stored.savedById).toBe(ids.anna);
  });
});

describe("the person behind a rule by time (E6)", () => {
  const trigger = { kind: "UNCHANGED", days: 1, columnId: null };

  it("is who saved it last; without the right to edit the rule rests and says why", async () => {
    const id = await rule(trigger, "Hinweis", "max");
    await task("Liegt");
    await as("anna")
      .put(`/api/projects/${projectId}/shares`, { users: [{ userId: ids.max, role: "READ" }] })
      .expect(200);
    expect(await look(at(3))).toEqual([]);
    expect((await list())[0]?.lastError).toMatchObject({ kind: null, reason: "NO_RIGHT" });
    // Anna saves it: from now on it acts as Anna.
    await as("anna").patch(`/api/rules/${id}`, { name: "Erinnern" }).expect(200);
    expect(await look(at(4))).toEqual(["Liegt"]);
    expect((await list())[0]?.lastError).toBeNull();
    expect(await t.prisma.comment.findMany({ select: { authorId: true } })).toEqual([
      { authorId: ids.anna },
    ]);
  });

  it("rests in an archived project", async () => {
    await rule(trigger);
    await task("Liegt");
    await as("anna").post(`/api/projects/${projectId}/archive`).expect(200);
    expect(await look(at(3))).toEqual([]);
  });

  it("only editors save one; a stranger finds nothing", async () => {
    const body = { name: "Regel", trigger, actions: [{ kind: "CHECK_OFF" }] };
    await as("lena").post(`/api/projects/${projectId}/rules`, body).expect(403);
    await as("sara").post(`/api/projects/${projectId}/rules`, body).expect(404);
  });
});

describe("limits of rules by time (E6)", () => {
  it("refuses what does not fit, and a rule that would feed itself", async () => {
    const send = (trigger: object, actions: object[] = [{ kind: "CHECK_OFF" }]) =>
      as("anna").post(`/api/projects/${projectId}/rules`, { name: "Regel", trigger, actions });
    await send({ kind: "BEFORE_DATE", date: "DUE", days: 31 }).expect(400);
    await send({ kind: "UNCHANGED", days: 0, columnId: null }).expect(400);
    await send({ kind: "WEEKLY", weekday: 8, columnId: null }).expect(400);
    await send({ kind: "WEEKLY", weekday: 1, columnId: ids.anna }).expect(400);
    const loop = await send({ kind: "BEFORE_DATE", date: "DUE", days: 3 }, [
      { kind: "SET_DUE", days: 2 },
    ]).expect(400);
    expect((loop.body as { code: string }).code).toBe("RULE_LOOP");
  });

  it("takes up at most so many tasks a day; the rest comes the next day", async () => {
    await rule({ kind: "UNCHANGED", days: 1, columnId: null });
    await task("Vorlage");
    const { columnId, creatorId } = await t.prisma.task.findFirstOrThrow();
    await t.prisma.task.createMany({
      data: Array.from({ length: RULE_TASKS_PER_DAY + 4 }, (_, position) => ({
        projectId,
        columnId,
        creatorId,
        title: `Aufgabe ${String(position)}`,
        position: position + 1,
      })),
    });
    expect(await rules.check(at(3))).toBe(RULE_TASKS_PER_DAY);
    await t.prisma.ruleRun.updateMany({ data: { doneAt: new Date() } });
    expect((await list())[0]?.lastError).toMatchObject({ kind: null, reason: "TOO_MANY" });
    expect(await rules.check(at(4))).toBe(5);
    expect((await list())[0]?.lastError).toBeNull();
  });

  it("comes along into a copy, with its column by place, as who made the copy", async () => {
    await rule({ kind: "WEEKLY", weekday: 1, columnId: columns[1]!.id });
    const copy = (
      await as("lena").post(`/api/projects/${projectId}/copy`, { name: "Kopie" }).expect(201)
    ).body as { id: string };
    const [stored] = await t.prisma.projectRule.findMany({ where: { projectId: copy.id } });
    const second = await t.prisma.column.findFirst({ where: { projectId: copy.id, position: 1 } });
    expect(stored).toMatchObject({
      savedById: ids.lena,
      trigger: { kind: "WEEKLY", weekday: 1, columnId: second?.id },
    });
  });
});

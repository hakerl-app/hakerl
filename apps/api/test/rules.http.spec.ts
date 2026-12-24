import {
  type BoardInfo,
  type ProjectRuleInfo,
  ruleFeedsItself,
  RULES_PER_PROJECT,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Rules of a project, their definition (E3, spec 4.20, plan step 5):
// readers of the project read them, editors define, switch and delete them. Trigger and
// actions are checked against the project, and a rule that would set itself off is refused.
// Cast: Anna owns "Onboarding", which Lena may read and Max may edit. Max owns "Vertrieb".
// Sara has no access to anything.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"home" | "sales", string>;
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
const create = (who: Who, body: object, projectId = projects.home) =>
  as(who).post(`/api/projects/${projectId}/rules`, body);
const urgent = () => ({
  name: "Dringend nach oben",
  trigger: { kind: "LABEL_ADDED", labelId: label },
  actions: [
    { kind: "SET_PRIORITY", priority: "HIGH" },
    { kind: "ASSIGN", userId: ids.max },
  ],
});
const code = (expected: string) => (response: { body: { code?: string } }) => {
  expect(response.body.code).toBe(expected);
};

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

async function oneRule(body: object = urgent()) {
  const list = (await create("anna", body).expect(201)).body as ProjectRuleInfo[];
  return list.at(-1)!.id;
}

beforeAll(async () => {
  t = await createTestApp();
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
  projects.home = await project("anna", "Onboarding", [
    ["lena", "READ"],
    ["max", "EDIT"],
  ]);
  projects.sales = await project("max", "Vertrieb", []);
  columns = (
    (await as("anna").get(`/api/projects/${projects.home}/board`).expect(200)).body as BoardInfo
  ).columns;
  label = (await as("anna").post("/api/labels", { name: "Dringend", color: "rot" }).expect(201))
    .body.id as string;
  other = (await as("anna").post("/api/labels", { name: "Kunde", color: "blau" }).expect(201)).body
    .id as string;
});

afterAll(async () => {
  await t.close();
});

describe("rules of a project (E3)", () => {
  it("needs a sign-in, and a stranger finds neither project nor rule", async () => {
    const id = await oneRule();
    await get(t.app, `/api/projects/${projects.home}/rules`).expect(401);
    await post(t.app, `/api/projects/${projects.home}/rules`).send(urgent()).expect(401);
    await patch(t.app, `/api/rules/${id}`).send({ enabled: false }).expect(401);
    await del(t.app, `/api/rules/${id}`).expect(401);

    await as("sara").get(`/api/projects/${projects.home}/rules`).expect(404);
    await create("sara", urgent()).expect(404);
    await as("sara").patch(`/api/rules/${id}`, { enabled: false }).expect(404);
    await as("sara").del(`/api/rules/${id}`).expect(404);
    // Unknown and hidden look the same.
    await as("sara")
      .patch("/api/rules/00000000-0000-7000-8000-000000000000", { name: "X" })
      .expect(404)
      .expect((response) => {
        expect(response.body.message).toBe("Rule not found");
      });
    const rule = await t.prisma.projectRule.findUniqueOrThrow({ where: { id } });
    expect(rule.enabled).toBe(true);
  });

  it("is read by readers of the project and defined, switched and deleted by its editors", async () => {
    const id = await oneRule();
    const list = (await as("lena").get(`/api/projects/${projects.home}/rules`).expect(200))
      .body as ProjectRuleInfo[];
    expect(list).toEqual([
      { id, projectId: projects.home, ...urgent(), enabled: true, lastError: null },
    ]);
    await create("lena", urgent()).expect(403);
    await as("lena").patch(`/api/rules/${id}`, { enabled: false }).expect(403);
    await as("lena").del(`/api/rules/${id}`).expect(403);

    // Max may edit the project: he switches the rule off, renames it and adds one, switched off.
    const off = (await as("max").patch(`/api/rules/${id}`, { enabled: false }).expect(200))
      .body as ProjectRuleInfo[];
    expect(off[0]?.enabled).toBe(false);
    const renamed = (
      await as("max")
        .patch(`/api/rules/${id}`, {
          name: "Neu",
          trigger: { kind: "ASSIGNED", userId: null },
          actions: [{ kind: "SET_DUE", days: 3 }],
        })
        .expect(200)
    ).body as ProjectRuleInfo[];
    expect(renamed[0]).toMatchObject({
      name: "Neu",
      trigger: { kind: "ASSIGNED", userId: null },
      actions: [{ kind: "SET_DUE", days: 3 }],
      enabled: false,
    });
    const two = (
      await create("max", {
        name: "Erledigt",
        trigger: { kind: "CHECKED_OFF" },
        actions: [{ kind: "COMMENT", body: "Fertig." }],
        enabled: false,
      }).expect(201)
    ).body as ProjectRuleInfo[];
    expect(two.map((rule) => [rule.name, rule.enabled])).toEqual([
      ["Neu", false],
      ["Erledigt", false],
    ]);
    await as("max").del(`/api/rules/${id}`).expect(204);
    expect(await t.prisma.projectRule.count()).toBe(1);
  });

  it("takes every trigger, and checks trigger and actions against the project", async () => {
    for (const trigger of [
      { kind: "TASK_CREATED" },
      { kind: "LABEL_ADDED", labelId: label },
      { kind: "ASSIGNED", userId: ids.lena },
      { kind: "ASSIGNED", userId: null },
      { kind: "MOVED_TO_COLUMN", columnId: columns[1]!.id },
      { kind: "CHECKED_OFF" },
      { kind: "PRIORITY_SET", priority: "HIGH" },
    ]) {
      await create("anna", {
        name: trigger.kind,
        trigger,
        actions: [{ kind: "COMMENT", body: "Gesehen." }],
      }).expect(201);
    }
    // Sara has no access, a label must exist, a column must belong to the project: in the
    // trigger as in the actions.
    const sales = (
      (await as("max").get(`/api/projects/${projects.sales}/board`).expect(200)).body as BoardInfo
    ).columns;
    const comment = [{ kind: "COMMENT", body: "X" }];
    const missing = "00000000-0000-7000-8000-000000000000";
    await create("anna", {
      name: "X",
      trigger: { kind: "ASSIGNED", userId: ids.sara },
      actions: comment,
    })
      .expect(400)
      .expect(code("ASSIGNEE_WITHOUT_ACCESS"));
    await create("anna", {
      name: "X",
      trigger: { kind: "TASK_CREATED" },
      actions: [{ kind: "ASSIGN", userId: ids.sara }],
    })
      .expect(400)
      .expect(code("ASSIGNEE_WITHOUT_ACCESS"));
    await create("anna", {
      name: "X",
      trigger: { kind: "LABEL_ADDED", labelId: missing },
      actions: comment,
    })
      .expect(400)
      .expect(code("UNKNOWN_LABEL"));
    await create("anna", {
      name: "X",
      trigger: { kind: "MOVED_TO_COLUMN", columnId: sales[0]!.id },
      actions: comment,
    })
      .expect(400)
      .expect(code("UNKNOWN_COLUMN"));
    await create("anna", {
      name: "X",
      trigger: { kind: "CHECKED_OFF" },
      actions: [{ kind: "MOVE_TO_COLUMN", columnId: sales[0]!.id }],
    })
      .expect(400)
      .expect(code("UNKNOWN_COLUMN"));
    // Sound input: a name, a known trigger, one to three actions.
    const trigger = { kind: "TASK_CREATED" };
    await create("anna", { name: "", trigger, actions: comment }).expect(400);
    await create("anna", { name: "X", trigger: { kind: "DELETED" }, actions: comment }).expect(400);
    await create("anna", { name: "X", trigger, actions: [] }).expect(400);
    await create("anna", {
      name: "X",
      trigger,
      actions: Array.from({ length: 4 }, () => ({ kind: "CHECK_OFF" })),
    }).expect(400);
    // A change of the actions is checked against the trigger that stays.
    const id = await oneRule();
    await as("anna")
      .patch(`/api/rules/${id}`, { actions: [{ kind: "ADD_LABEL", labelId: label }] })
      .expect(400)
      .expect(code("RULE_LOOP"));
  });

  it("refuses a rule that would set itself off again", async () => {
    const loops = [
      [
        { kind: "LABEL_ADDED", labelId: label },
        { kind: "ADD_LABEL", labelId: label },
      ],
      [
        { kind: "ASSIGNED", userId: ids.max },
        { kind: "ASSIGN", userId: ids.max },
      ],
      [
        { kind: "ASSIGNED", userId: null },
        { kind: "ASSIGN", userId: ids.lena },
      ],
      [
        { kind: "MOVED_TO_COLUMN", columnId: columns[1]!.id },
        { kind: "MOVE_TO_COLUMN", columnId: columns[1]!.id },
      ],
      [{ kind: "CHECKED_OFF" }, { kind: "CHECK_OFF" }],
      [
        { kind: "PRIORITY_SET", priority: "LOW" },
        { kind: "SET_PRIORITY", priority: "LOW" },
      ],
    ] as const;
    for (const [trigger, action] of loops) {
      expect(ruleFeedsItself(trigger, [action])).toBe(true);
      await create("anna", {
        name: "Schleife",
        trigger,
        actions: [{ kind: "COMMENT", body: "Erst das." }, action],
      })
        .expect(400)
        .expect(code("RULE_LOOP"));
    }
    // Something else is fine: another label, another person, another column.
    await create("anna", {
      name: "Kein Kreis",
      trigger: { kind: "LABEL_ADDED", labelId: label },
      actions: [
        { kind: "ADD_LABEL", labelId: other },
        { kind: "REMOVE_LABEL", labelId: label },
      ],
    }).expect(201);
    expect(await t.prisma.projectRule.count()).toBe(1);
  });

  it("keeps at most twenty, and none in the inbox", async () => {
    for (let n = 0; n < RULES_PER_PROJECT; n += 1) {
      await create("anna", { ...urgent(), name: `Regel ${String(n)}` }).expect(201);
    }
    await create("anna", urgent()).expect(409).expect(code("TOO_MANY_RULES"));
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body as { id: string };
    await create(
      "anna",
      { name: "X", trigger: { kind: "TASK_CREATED" }, actions: [{ kind: "CHECK_OFF" }] },
      inbox.id,
    )
      .expect(400)
      .expect(code("INBOX_FIXED"));
  });

  it("stays with an archived project and goes with a deleted one", async () => {
    await oneRule();
    await as("anna").post(`/api/projects/${projects.home}/archive`).expect(200);
    expect(await t.prisma.projectRule.count()).toBe(1);
    // An archived project is read only: its rules are, too.
    await create("anna", urgent()).expect(409);
    await t.prisma.project.delete({ where: { id: projects.home } });
    expect(await t.prisma.projectRule.count()).toBe(0);
  });
});

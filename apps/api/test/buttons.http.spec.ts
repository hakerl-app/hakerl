import {
  type BoardInfo,
  BUTTONS_PER_PROJECT,
  type ButtonRunResult,
  type ProjectButtonInfo,
  type TaskDetails,
  type TaskHistoryPage,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Buttons of a project (E4, spec 4.20, plan step 3): readers of the
// project read them, editors define them, and whoever may edit a task presses them on it, with
// a way back.
// Cast: Anna owns "Onboarding", which Lena may read and Max may edit. Max owns "Vertrieb",
// which Anna may edit. Sara has no access to anything.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"home" | "sales", string>;
let columns: BoardInfo["columns"];
let taskId: string;
let label: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const details = async (who: Who = "anna", id = taskId) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;
const create = (who: Who, body: object, projectId = projects.home) =>
  as(who).post(`/api/projects/${projectId}/buttons`, body);
const press = (who: Who, buttonId: string, id = taskId) =>
  as(who).post(`/api/tasks/${id}/buttons/${buttonId}/run`);
const steps = () => [
  { kind: "ASSIGN", userId: ids.max },
  { kind: "ADD_LABEL", labelId: label },
  { kind: "SET_PRIORITY", priority: "HIGH" },
  { kind: "MOVE_TO_COLUMN", columnId: columns[1]!.id },
  { kind: "COMMENT", body: "Übernommen." },
];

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

async function oneButton(body: object = { name: "Übernehmen", steps: steps() }) {
  const list = (await create("anna", body).expect(201)).body as ProjectButtonInfo[];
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
  projects.sales = await project("max", "Vertrieb", [["anna", "EDIT"]]);
  columns = (
    (await as("anna").get(`/api/projects/${projects.home}/board`).expect(200)).body as BoardInfo
  ).columns;
  taskId = (
    await as("anna")
      .post(`/api/projects/${projects.home}/tasks`, { title: "Router tauschen" })
      .expect(201)
  ).body.id as string;
  label = (await as("anna").post("/api/labels", { name: "Dringend", color: "rot" }).expect(201))
    .body.id as string;
  await t.prisma.notification.deleteMany();
});

afterAll(async () => {
  await t.close();
});

describe("buttons of a project (E4)", () => {
  it("needs a sign-in, and a stranger finds neither project nor button", async () => {
    const id = await oneButton();
    await get(t.app, `/api/projects/${projects.home}/buttons`).expect(401);
    await post(t.app, `/api/projects/${projects.home}/buttons`)
      .send({ name: "X", steps: [{ kind: "CHECK_OFF" }] })
      .expect(401);
    await patch(t.app, `/api/buttons/${id}`).send({ name: "X" }).expect(401);
    await del(t.app, `/api/buttons/${id}`).expect(401);
    await put(t.app, `/api/projects/${projects.home}/buttons/order`)
      .send({ ids: [id] })
      .expect(401);
    await post(t.app, `/api/tasks/${taskId}/buttons/${id}/run`).expect(401);
    await post(t.app, `/api/tasks/${taskId}/buttons/undo`)
      .send({ projectId: projects.home, commentIds: [] })
      .expect(401);

    await as("sara").get(`/api/projects/${projects.home}/buttons`).expect(404);
    await create("sara", { name: "X", steps: [{ kind: "CHECK_OFF" }] }).expect(404);
    await as("sara").patch(`/api/buttons/${id}`, { name: "X" }).expect(404);
    await as("sara").del(`/api/buttons/${id}`).expect(404);
    await as("sara")
      .put(`/api/projects/${projects.home}/buttons/order`, { ids: [id] })
      .expect(404);
    await press("sara", id).expect(404);
    await as("sara")
      .post(`/api/tasks/${taskId}/buttons/undo`, { projectId: projects.home, commentIds: [] })
      .expect(404);
    expect((await details()).priority).toBe("NONE");
    expect(await t.prisma.projectButton.count()).toBe(1);
  });

  it("is read by readers of the project and defined by its editors", async () => {
    const id = await oneButton();
    const list = (await as("lena").get(`/api/projects/${projects.home}/buttons`).expect(200))
      .body as ProjectButtonInfo[];
    expect(list).toEqual([{ id, projectId: projects.home, name: "Übernehmen", steps: steps() }]);
    await create("lena", { name: "X", steps: [{ kind: "CHECK_OFF" }] }).expect(403);
    await as("lena").patch(`/api/buttons/${id}`, { name: "X" }).expect(403);
    await as("lena").del(`/api/buttons/${id}`).expect(403);
    // Max may edit the project: he renames the button and adds one.
    const renamed = (await as("max").patch(`/api/buttons/${id}`, { name: "Nehme ich" }).expect(200))
      .body as ProjectButtonInfo[];
    expect(renamed[0]?.name).toBe("Nehme ich");
    await create("max", { name: "Fertig", steps: [{ kind: "CHECK_OFF" }] }).expect(201);
  });

  it("checks the steps against the project and keeps at most ten", async () => {
    // Sara has no access, a label must exist, a column must belong to the project.
    await create("anna", {
      name: "X",
      steps: [{ kind: "ASSIGN", userId: ids.sara }],
    })
      .expect(400)
      .expect((response) => {
        expect(response.body.code).toBe("ASSIGNEE_WITHOUT_ACCESS");
      });
    await create("anna", {
      name: "X",
      steps: [{ kind: "ADD_LABEL", labelId: "00000000-0000-7000-8000-000000000000" }],
    })
      .expect(400)
      .expect((response) => {
        expect(response.body.code).toBe("UNKNOWN_LABEL");
      });
    const sales = (
      (await as("max").get(`/api/projects/${projects.sales}/board`).expect(200)).body as BoardInfo
    ).columns;
    await create("anna", {
      name: "X",
      steps: [{ kind: "MOVE_TO_COLUMN", columnId: sales[0]!.id }],
    })
      .expect(400)
      .expect((response) => {
        expect(response.body.code).toBe("UNKNOWN_COLUMN");
      });
    // Sound input: a name, one to five steps of the known kinds.
    await create("anna", { name: "", steps: [{ kind: "CHECK_OFF" }] }).expect(400);
    await create("anna", { name: "X", steps: [] }).expect(400);
    await create("anna", {
      name: "X",
      steps: Array.from({ length: 6 }, () => ({ kind: "CHECK_OFF" })),
    }).expect(400);
    await create("anna", { name: "X", steps: [{ kind: "DELETE" }] }).expect(400);
    await create("anna", { name: "X", steps: [{ kind: "SET_DUE", days: 366 }] }).expect(400);

    for (let n = 0; n < BUTTONS_PER_PROJECT; n += 1) {
      await create("anna", { name: `Knopf ${n}`, steps: [{ kind: "CHECK_OFF" }] }).expect(201);
    }
    await create("anna", { name: "Einer zu viel", steps: [{ kind: "CHECK_OFF" }] })
      .expect(409)
      .expect((response) => {
        expect(response.body.code).toBe("TOO_MANY_BUTTONS");
      });
  });

  it("has no buttons in the inbox", async () => {
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body as { id: string };
    await create("anna", { name: "X", steps: [{ kind: "CHECK_OFF" }] }, inbox.id)
      .expect(400)
      .expect((response) => {
        expect(response.body.code).toBe("INBOX_FIXED");
      });
  });

  it("orders the buttons, naming every one once", async () => {
    const first = await oneButton({ name: "Eins", steps: [{ kind: "CHECK_OFF" }] });
    const second = await oneButton({ name: "Zwei", steps: [{ kind: "CHECK_OFF" }] });
    const ordered = (
      await as("anna")
        .put(`/api/projects/${projects.home}/buttons/order`, { ids: [second, first] })
        .expect(200)
    ).body as ProjectButtonInfo[];
    expect(ordered.map((button) => button.name)).toEqual(["Zwei", "Eins"]);
    await as("anna")
      .put(`/api/projects/${projects.home}/buttons/order`, { ids: [second] })
      .expect(400)
      .expect((response) => {
        expect(response.body.code).toBe("BUTTON_ORDER");
      });
    await as("lena")
      .put(`/api/projects/${projects.home}/buttons/order`, { ids: [first, second] })
      .expect(403);
  });

  it("deletes a button; the history keeps its name", async () => {
    const id = await oneButton();
    await press("anna", id).expect(200);
    await as("anna").del(`/api/buttons/${id}`).expect(204);
    await as("anna").patch(`/api/buttons/${id}`, { name: "X" }).expect(404);
    const history = (await as("anna").get(`/api/tasks/${taskId}/history`).expect(200))
      .body as TaskHistoryPage;
    expect(history.entries.some((entry) => entry.via?.name === "Übernehmen")).toBe(true);
  });
});

describe("pressing a button (E4)", () => {
  it("runs every step on the task and takes it all back", async () => {
    const id = await oneButton();
    const result = (await press("max", id).expect(200)).body as ButtonRunResult;
    expect(result.results.every((entry) => entry.skipped === null)).toBe(true);
    expect(result.task).toMatchObject({ priority: "HIGH", columnId: columns[1]!.id });
    expect(result.task.assignees.map((person) => person.id)).toEqual([ids.max]);
    expect(result.task.labels.map((entry) => entry.id)).toEqual([label]);
    expect(await t.prisma.comment.count({ where: { taskId } })).toBe(1);
    expect(result.undo).toMatchObject({
      projectId: projects.home,
      done: false,
      priority: "NONE",
      assigneeIds: [],
      labelIds: [],
    });
    expect(result.undo?.commentIds).toHaveLength(1);

    // Meanwhile Anna changes the title: the way back leaves that alone.
    await as("anna").patch(`/api/tasks/${taskId}`, { title: "Router tauschen (neu)" }).expect(200);
    const back = (
      await as("max").post(`/api/tasks/${taskId}/buttons/undo`, result.undo!).expect(200)
    ).body as TaskDetails;
    expect(back).toMatchObject({
      title: "Router tauschen (neu)",
      priority: "NONE",
      columnId: columns[0]!.id,
      assignees: [],
      labels: [],
    });
    expect(await t.prisma.comment.count({ where: { taskId } })).toBe(0);
  });

  it("takes a check-off back to the card's old place", async () => {
    const other = (
      await as("anna")
        .post(`/api/projects/${projects.home}/tasks`, { title: "Kabel prüfen" })
        .expect(201)
    ).body.id as string;
    const before = (await details("anna", taskId)).position;
    const id = await oneButton({ name: "Fertig", steps: [{ kind: "CHECK_OFF" }] });
    const result = (await press("anna", id).expect(200)).body as ButtonRunResult;
    expect(result.task).toMatchObject({ done: true, columnId: columns[2]!.id });
    const back = (
      await as("anna").post(`/api/tasks/${taskId}/buttons/undo`, result.undo!).expect(200)
    ).body as TaskDetails;
    expect(back).toMatchObject({ done: false, columnId: columns[0]!.id });
    const board = (await as("anna").get(`/api/projects/${projects.home}/board`).expect(200))
      .body as BoardInfo;
    const order = board.tasks
      .filter((task) => task.columnId === columns[0]!.id)
      .sort((a, b) => a.position - b.position)
      .map((task) => task.id);
    expect(order.indexOf(taskId) < order.indexOf(other)).toBe(
      before < (await details("anna", other)).position,
    );
    const kinds = (
      (await as("anna").get(`/api/tasks/${taskId}/history`).expect(200)).body as TaskHistoryPage
    ).entries.map((entry) => entry.kind);
    expect(kinds.filter((kind) => kind === "REOPENED")).toHaveLength(1);
  });

  it("names what it left out", async () => {
    const id = await oneButton({
      name: "Max nimmt",
      steps: [
        { kind: "ASSIGN", userId: ids.max },
        { kind: "SET_PRIORITY", priority: "LOW" },
      ],
    });
    // Max loses his access: the step that assigns him is left out, the other runs.
    await as("anna").put(`/api/projects/${projects.home}/shares`, { users: [] }).expect(200);
    const result = (await press("anna", id).expect(200)).body as ButtonRunResult;
    expect(result.results).toEqual([
      { kind: "ASSIGN", skipped: "ASSIGNEE_WITHOUT_ACCESS" },
      { kind: "SET_PRIORITY", skipped: null },
    ]);
    expect(result.task.priority).toBe("LOW");
    expect(result.undo).toEqual({ projectId: projects.home, priority: "NONE", commentIds: [] });
  });

  it("needs the right to edit the task", async () => {
    const id = await oneButton();
    await press("lena", id)
      .expect(403)
      .expect((response) => {
        expect(response.body.code).toBe("FORBIDDEN");
      });
    await as("lena")
      .post(`/api/tasks/${taskId}/buttons/undo`, {
        projectId: projects.home,
        priority: "HIGH",
        commentIds: [],
      })
      .expect(403);
    expect((await details()).priority).toBe("NONE");
    expect(await t.prisma.comment.count()).toBe(0);
  });

  it("is a button of a project the task stands in and the user sees (A17)", async () => {
    const sales = (
      (await as("max").get(`/api/projects/${projects.sales}/board`).expect(200)).body as BoardInfo
    ).columns;
    const sold = (
      (
        await create(
          "max",
          { name: "Verkauft", steps: [{ kind: "MOVE_TO_COLUMN", columnId: sales[1]!.id }] },
          projects.sales,
        ).expect(201)
      ).body as ProjectButtonInfo[]
    )[0]!.id;
    // Not in "Vertrieb" yet: that button is unknown at this task.
    await press("anna", sold)
      .expect(404)
      .expect((response) => {
        expect(response.body.message).toBe("Button not found");
      });
    await as("anna")
      .post(`/api/tasks/${taskId}/projects`, { projectId: projects.sales })
      .expect(201);
    const result = (await press("anna", sold).expect(200)).body as ButtonRunResult;
    expect(result.results).toEqual([{ kind: "MOVE_TO_COLUMN", skipped: null }]);
    expect((await t.prisma.taskPlacement.findFirstOrThrow({ where: { taskId } })).columnId).toBe(
      sales[1]!.id,
    );
    // The way back puts the card on that board back.
    await as("anna").post(`/api/tasks/${taskId}/buttons/undo`, result.undo!).expect(200);
    expect((await t.prisma.taskPlacement.findFirstOrThrow({ where: { taskId } })).columnId).toBe(
      sales[0]!.id,
    );
    // Lena reads the home project only: a button of "Vertrieb" does not exist for her, and an
    // unknown one reads the same.
    await press("lena", sold).expect(404);
    await press("lena", "00000000-0000-7000-8000-000000000000").expect(404);
  });

  it("does not take back comments of others or of long ago", async () => {
    const id = await oneButton({ name: "Notiz", steps: [{ kind: "COMMENT", body: "Gesehen." }] });
    const result = (await press("max", id).expect(200)).body as ButtonRunResult;
    // Anna sends Max's way back as her own: his comment stays.
    await as("anna").post(`/api/tasks/${taskId}/buttons/undo`, result.undo!).expect(200);
    expect(await t.prisma.comment.count()).toBe(1);
    // An hour later his own way back is too late for the comment.
    await t.prisma.comment.updateMany({ data: { createdAt: new Date(Date.now() - 61 * 60_000) } });
    await as("max").post(`/api/tasks/${taskId}/buttons/undo`, result.undo!).expect(200);
    expect(await t.prisma.comment.count()).toBe(1);
  });

  it("tells the boards and the bells", async () => {
    const id = await oneButton();
    await press("anna", id).expect(200);
    // Max was made responsible and hears of it; the comment is Anna's and tells him too.
    const told = await t.prisma.notification.findMany({ where: { userId: ids.max } });
    expect(told.map((entry) => entry.type).sort()).toEqual(["ASSIGNED", "COMMENT"]);
    expect(await t.prisma.notification.count({ where: { userId: ids.anna } })).toBe(0);
  });
});

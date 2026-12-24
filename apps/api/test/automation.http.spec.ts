import type { AutomationAction, BoardInfo, TaskDetails, TaskHistoryPage } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AutomationService, type AutomationSource } from "../src/automation/automation.service.js";
import { ApiError } from "../src/common/api-error.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The actions that buttons and rules share (E3, E4, plan step 2): one change
// of the task through the same rules as by hand, comments in the same transaction, the rights
// of who sets them off and nothing more.
// Cast: Anna owns "Onboarding" (the home project), which Lena may read and Max may edit. Max
// owns "Vertrieb", which Anna may edit. Sara has no access to anything.

type Who = "anna" | "max" | "lena" | "sara";

let t: TestApp;
let automation: AutomationService;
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
});
const details = async (who: Who = "anna", id = taskId) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;
const actor = (who: Who) => ({ id: ids[who], timezone: "Europe/Vienna" });
const button = (projectId = projects.home): AutomationSource => ({
  projectId,
  via: { kind: "BUTTON", name: "Erledigt melden", projectId },
});
const run = (who: Who, actions: AutomationAction[], source = button()) =>
  automation.run(actor(who), taskId, actions, source);
const history = async (who: Who = "anna") =>
  ((await as(who).get(`/api/tasks/${taskId}/history`).expect(200)).body as TaskHistoryPage).entries;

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

async function refusal(work: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ApiError) {
      const { code } = error.getResponse() as { code: string };
      return { status: error.getStatus(), code };
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

beforeAll(async () => {
  t = await createTestApp();
  automation = t.app.get(AutomationService);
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

describe("actions of buttons and rules (E3, E4)", () => {
  it("carries every kind of action out as one change", async () => {
    const outcome = await run("max", [
      { kind: "ASSIGN", userId: ids.anna },
      { kind: "ADD_LABEL", labelId: label },
      { kind: "SET_PRIORITY", priority: "HIGH" },
      { kind: "SET_DUE", days: 3 },
      { kind: "MOVE_TO_COLUMN", columnId: columns[1]!.id },
      { kind: "COMMENT", body: "Bitte bis Freitag." },
    ]);
    expect(outcome.results.every((result) => result.skipped === null)).toBe(true);
    // The way back names what changed, as it was before.
    expect(outcome.undo).toMatchObject({
      projectId: projects.home,
      done: false,
      place: { columnId: columns[0]!.id },
      priority: "NONE",
      due: null,
      assigneeIds: [],
      labelIds: [],
    });
    expect(outcome.undo?.commentIds).toHaveLength(1);
    const task = await details();
    expect(task.assignees.map((person) => person.id)).toEqual([ids.anna]);
    expect(task.labels.map((entry) => entry.id)).toEqual([label]);
    expect(task.priority).toBe("HIGH");
    expect(task.columnId).toBe(columns[1]!.id);
    expect(task.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(task.dueAt).toBeNull();
    // The comment is Max's, and Anna hears of it and of being made responsible.
    const comment = await t.prisma.comment.findFirstOrThrow({ where: { taskId } });
    expect(comment).toMatchObject({ authorId: ids.max, body: "Bitte bis Freitag." });
    const told = await t.prisma.notification.findMany({ where: { userId: ids.anna } });
    expect(told.map((entry) => entry.type).sort()).toEqual(["ASSIGNED", "COMMENT"]);

    // The history names the button for readers of its project, and never folds it into a
    // change by hand.
    const entries = await history("lena");
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries.filter((row) => row.kind !== "CREATED")) {
      expect(entry.via).toEqual({ kind: "BUTTON", name: "Erledigt melden" });
      expect(entry.actor?.id).toBe(ids.max);
    }
    await as("max").patch(`/api/tasks/${taskId}`, { priority: "LOW" }).expect(200);
    const priorities = (await history()).filter((row) => row.field === "priority");
    expect(priorities.map((row) => row.via)).toEqual([
      null,
      { kind: "BUTTON", name: "Erledigt melden" },
    ]);
  });

  it("leaves out what cannot be done any more and carries out the rest", async () => {
    const gone = (await as("anna").post("/api/labels", { name: "Alt", color: "blau" }).expect(201))
      .body.id as string;
    await t.prisma.label.delete({ where: { id: gone } });
    const outcome = await run("anna", [
      { kind: "ASSIGN", userId: ids.sara },
      { kind: "ADD_LABEL", labelId: gone },
      { kind: "MOVE_TO_COLUMN", columnId: "00000000-0000-7000-8000-000000000000" },
      { kind: "SET_PRIORITY", priority: "LOW" },
    ]);
    expect(outcome.results).toEqual([
      { kind: "ASSIGN", skipped: "ASSIGNEE_WITHOUT_ACCESS" },
      { kind: "ADD_LABEL", skipped: "UNKNOWN_LABEL" },
      { kind: "MOVE_TO_COLUMN", skipped: "COLUMN_GONE" },
      { kind: "SET_PRIORITY", skipped: null },
    ]);
    const task = await details();
    expect(task.priority).toBe("LOW");
    expect(task.assignees).toEqual([]);
  });

  it("does not set a due date before the start", async () => {
    await as("anna").patch(`/api/tasks/${taskId}`, { start: "2999-01-01" }).expect(200);
    const outcome = await run("anna", [{ kind: "SET_DUE", days: 0 }]);
    expect(outcome.results).toEqual([{ kind: "SET_DUE", skipped: "START_AFTER_DUE" }]);
    expect(outcome.undo).toBeNull();
    expect((await details()).dueDate).toBeNull();
  });

  it("checks off into the done column; a move elsewhere in the same breath is left out", async () => {
    const outcome = await run("anna", [
      { kind: "MOVE_TO_COLUMN", columnId: columns[1]!.id },
      { kind: "CHECK_OFF" },
    ]);
    expect(outcome.results).toEqual([
      { kind: "MOVE_TO_COLUMN", skipped: "DONE_COLUMN" },
      { kind: "CHECK_OFF", skipped: null },
    ]);
    const task = await details();
    expect(task.done).toBe(true);
    expect(task.columnId).toBe(columns[2]!.id);
    // Done already: checking off again changes nothing, and a move must not open it again.
    const again = await run("anna", [
      { kind: "CHECK_OFF" },
      { kind: "MOVE_TO_COLUMN", columnId: columns[0]!.id },
    ]);
    expect(again.undo).toBeNull();
    expect((await details()).done).toBe(true);
    // A move into the done column checks off, as on the board.
    await as("anna").patch(`/api/tasks/${taskId}`, { done: false }).expect(200);
    await run("anna", [{ kind: "MOVE_TO_COLUMN", columnId: columns[2]!.id }]);
    expect((await details()).done).toBe(true);
  });

  it("writes the history of a check-off once", async () => {
    await run("anna", [{ kind: "CHECK_OFF" }, { kind: "SET_PRIORITY", priority: "HIGH" }]);
    const kinds = (await history()).map((entry) => entry.kind);
    expect(kinds.filter((kind) => kind === "DONE")).toHaveLength(1);
  });

  it("needs the right to edit the task, as by hand", async () => {
    expect(await refusal(run("lena", [{ kind: "SET_PRIORITY", priority: "HIGH" }]))).toEqual({
      status: 403,
      code: "FORBIDDEN",
    });
    expect(await refusal(run("sara", [{ kind: "COMMENT", body: "Hallo" }]))).toEqual({
      status: 404,
      code: "NOT_FOUND",
    });
    expect(await t.prisma.comment.count()).toBe(0);
    expect((await details()).priority).toBe("NONE");
  });

  it("moves a card only on a board the task stands on and the actor sees (A17)", async () => {
    const sales = (
      (await as("max").get(`/api/projects/${projects.sales}/board`).expect(200)).body as BoardInfo
    ).columns;
    // Not on the board of "Vertrieb" yet.
    const outside = await run(
      "anna",
      [{ kind: "MOVE_TO_COLUMN", columnId: sales[1]!.id }],
      button(projects.sales),
    );
    expect(outside.results).toEqual([{ kind: "MOVE_TO_COLUMN", skipped: "NOT_ON_BOARD" }]);
    // On it: the card there moves, the one in its own project stays.
    await as("anna")
      .post(`/api/tasks/${taskId}/projects`, { projectId: projects.sales })
      .expect(201);
    const placed = await run(
      "anna",
      [{ kind: "MOVE_TO_COLUMN", columnId: sales[1]!.id }],
      button(projects.sales),
    );
    expect(placed.results).toEqual([{ kind: "MOVE_TO_COLUMN", skipped: null }]);
    expect(placed.undo?.place?.columnId).toBe(sales[0]!.id);
    const placement = await t.prisma.taskPlacement.findFirstOrThrow({ where: { taskId } });
    expect(placement.columnId).toBe(sales[1]!.id);
    expect((await details()).columnId).toBe(columns[0]!.id);
    // A column of another project than the source is unknown there.
    const foreign = await run(
      "anna",
      [{ kind: "MOVE_TO_COLUMN", columnId: columns[1]!.id }],
      button(projects.sales),
    );
    expect(foreign.results).toEqual([{ kind: "MOVE_TO_COLUMN", skipped: "COLUMN_GONE" }]);
  });

  it("names the button in the history only to readers of its project", async () => {
    await as("anna")
      .post(`/api/tasks/${taskId}/projects`, { projectId: projects.sales })
      .expect(201);
    await run("max", [{ kind: "SET_PRIORITY", priority: "HIGH" }], button(projects.sales));
    // Lena reads "Onboarding" only: she learns that a button did it, not which one.
    const lena = (await history("lena")).find((entry) => entry.field === "priority");
    expect(lena?.via).toEqual({ kind: "BUTTON", name: null });
    const anna = (await history("anna")).find((entry) => entry.field === "priority");
    expect(anna?.via).toEqual({ kind: "BUTTON", name: "Erledigt melden" });
  });
});

import type { BoardInfo, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Taking a check-off back (V52, G5): POST /api/tasks/:id/undo-done. The task is open again and
// stands where it stood; a repeating task takes its rule back from the next one, which goes.
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com` })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await post(t.app, "/api/projects")
    .set("Cookie", cookies.anna)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

async function board(): Promise<BoardInfo> {
  return (await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies.anna))
    .body as BoardInfo;
}

/** The titles of each column, top to bottom. */
async function columns(): Promise<Record<string, string[]>> {
  const { columns: list, tasks } = await board();
  return Object.fromEntries(
    list.map((column) => [
      column.name,
      tasks
        .filter((task) => task.columnId === column.id)
        .sort((a, b) => a.position - b.position)
        .map((task) => task.title),
    ]),
  );
}

async function create(title: string, extra: object = {}): Promise<TaskDetails> {
  return (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title, ...extra })
      .expect(201)
  ).body as TaskDetails;
}

/** Checks a task off and gives the place it had before, as the browser knows it. */
async function checkOff(id: string, who: Who = "anna") {
  const before = (await board()).tasks.find((task) => task.id === id);
  if (!before) throw new Error("not on the board");
  const done = await patch(t.app, `/api/tasks/${id}`)
    .set("Cookie", cookies[who])
    .send({ done: true })
    .expect(200);
  return {
    place: { columnId: before.columnId, position: before.position },
    done: done.body as TaskDetails,
  };
}

const undo = (who: Who, id: string, place: object) =>
  post(t.app, `/api/tasks/${id}/undo-done`).set("Cookie", cookies[who]).send(place);

describe("taking a check-off back (V52)", () => {
  it("opens the task again at its place in its column", async () => {
    await create("Alpha");
    const beta = await create("Beta");
    await create("Gamma");
    const { place } = await checkOff(beta.id);
    // Checked off, the card went to the top of the done column (spec 4.4).
    expect(await columns()).toMatchObject({ Offen: ["Alpha", "Gamma"], Erledigt: ["Beta"] });

    const back = await undo("tom", beta.id, place).expect(200);
    expect(back.body).toMatchObject({ done: false, doneAt: null });
    expect(await columns()).toMatchObject({ Offen: ["Alpha", "Beta", "Gamma"], Erledigt: [] });
  });

  it("keeps the place among the cards that are left, also when one of them went meanwhile", async () => {
    const alpha = await create("Alpha");
    const beta = await create("Beta");
    await create("Gamma");
    const { place } = await checkOff(beta.id);
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Delta" })
      .expect(201);
    await t.prisma.task.update({ where: { id: alpha.id }, data: { deletedAt: new Date() } });
    await undo("anna", beta.id, place).expect(200);
    expect((await columns())["Offen"]).toEqual(["Beta", "Gamma", "Delta"]);
  });

  it("leaves the card where it is in a project without a done column", async () => {
    const { columns: list } = await board();
    const doneColumn = list.find((column) => column.name === "Erledigt");
    await patch(t.app, `/api/columns/${doneColumn?.id ?? ""}`)
      .set("Cookie", cookies.anna)
      .send({ done: false })
      .expect(200);
    await create("Alpha");
    const beta = await create("Beta");
    const { place } = await checkOff(beta.id);
    expect((await columns())["Offen"]).toEqual(["Alpha", "Beta"]);
    await undo("anna", beta.id, place).expect(200);
    expect((await columns())["Offen"]).toEqual(["Alpha", "Beta"]);
    expect((await board()).tasks.find((task) => task.id === beta.id)).toMatchObject({
      done: false,
    });
  });

  it("goes to the first open column when the column it names is the done column", async () => {
    const { columns: list } = await board();
    const beta = await create("Beta");
    const { place } = await checkOff(beta.id);
    const doneColumn = list.find((column) => column.done)?.id ?? "";
    await undo("anna", beta.id, { ...place, columnId: doneColumn }).expect(200);
    expect((await board()).tasks.find((task) => task.id === beta.id)).toMatchObject({
      done: false,
      columnId: list.find((column) => column.name === "Offen")?.id,
    });
  });
});

describe("taking a check-off of a repeating task back (V52, spec 4.2)", () => {
  const MONDAY = { date: "2026-11-30", time: null };
  const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };

  it("takes the next task away and gives the rule back", async () => {
    const task = await create("Sicherung prüfen", { due: MONDAY });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: weekly })
      .expect(200);
    const { place, done } = await checkOff(task.id, "tom");
    const nextId = done.nextTask?.id ?? "";
    expect(nextId).not.toBe("");

    const back = await undo("tom", task.id, place).expect(200);
    expect(back.body).toMatchObject({
      done: false,
      recurrence: weekly,
      recurring: true,
      nextTask: null,
    });
    // The next one is gone for good, not in the trash.
    expect(await t.prisma.task.findUnique({ where: { id: nextId } })).toBeNull();
    expect((await columns())["Offen"]).toEqual(["Sicherung prüfen"]);
    // Checked off again, the series goes on as before: one next task.
    const again = await checkOff(task.id);
    expect(again.done.nextTask).not.toBeNull();
    expect((await board()).tasks.filter((entry) => !entry.done)).toHaveLength(1);
  });

  it("keeps the check-off when somebody worked on the next task already", async () => {
    const task = await create("Sicherung prüfen", { due: MONDAY });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: weekly })
      .expect(200);
    const { place, done } = await checkOff(task.id);
    const nextId = done.nextTask?.id ?? "";
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await patch(t.app, `/api/tasks/${nextId}`)
      .set("Cookie", cookies.anna)
      .send({ title: "Sicherung prüfen (Server B)" })
      .expect(200);
    const refused = await undo("anna", task.id, place).expect(409);
    expect(refused.body.code).toBe("SERIES_MOVED_ON");
    expect(await t.prisma.task.findUnique({ where: { id: nextId } })).not.toBeNull();
    expect((await t.prisma.task.findUnique({ where: { id: task.id } }))?.done).toBe(true);
  });

  it("keeps the check-off when the next task has a dependency (A14)", async () => {
    const task = await create("Sicherung prüfen", { due: MONDAY });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: weekly })
      .expect(200);
    const other = await create("Bericht schreiben");
    const { place, done } = await checkOff(task.id);
    const nextId = done.nextTask?.id ?? "";
    await post(t.app, `/api/tasks/${other.id}/relations`)
      .set("Cookie", cookies.anna)
      .send({ kind: "WAITS_FOR", taskId: nextId })
      .expect(201);
    expect((await undo("anna", task.id, place).expect(409)).body.code).toBe("SERIES_MOVED_ON");
    // The next task and its dependency are still there.
    expect(await t.prisma.taskRelation.count({ where: { fromTaskId: nextId } })).toBe(1);
  });

  it("keeps the check-off when the next task has a comment", async () => {
    const task = await create("Sicherung prüfen", { due: MONDAY });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: weekly })
      .expect(200);
    const { place, done } = await checkOff(task.id);
    await post(t.app, `/api/tasks/${done.nextTask?.id ?? ""}/comments`)
      .set("Cookie", cookies.anna)
      .send({ body: "Schon angefangen" })
      .expect(201);
    expect((await undo("anna", task.id, place).expect(409)).body.code).toBe("SERIES_MOVED_ON");
  });
});

describe("what a check-off taken back may touch (review of step 5)", () => {
  const MONDAY = { date: "2026-11-30", time: null };
  const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };
  async function series(extra: object = {}) {
    const task = await create("Sicherung prüfen", { due: MONDAY, ...extra });
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ recurrence: weekly })
      .expect(200);
    return task;
  }

  it("leaves an older next task alone when the task was opened and ticked once more", async () => {
    const task = await series();
    const first = await checkOff(task.id);
    const nextId = first.done.nextTask?.id ?? "";
    // Opened again by hand and ticked once more: this tick makes no new task, the rule is
    // with the next one already.
    await patch(t.app, `/api/tasks/${task.id}`)
      .set("Cookie", cookies.anna)
      .send({ done: false })
      .expect(200);
    const { place } = await checkOff(task.id);
    const back = await undo("anna", task.id, place);
    expect([back.status, back.body.done, back.body.recurring]).toEqual([200, false, false]);
    expect(await t.prisma.task.findUnique({ where: { id: nextId } })).not.toBeNull();
  });

  it("counts a ticked checklist item, a reminder or „Mein Tag“ of the next task as work on it", async () => {
    for (const work of ["subtask", "reminder", "myDay"] as const) {
      await t.prisma.task.deleteMany({});
      const task = await series();
      await post(t.app, `/api/tasks/${task.id}/subtasks`)
        .set("Cookie", cookies.anna)
        .send({ title: "Band wechseln" })
        .expect(201);
      const { place, done } = await checkOff(task.id);
      const next = await get(t.app, `/api/tasks/${done.nextTask?.id ?? ""}`)
        .set("Cookie", cookies.anna)
        .expect(200);
      const nextId = next.body.id as string;
      if (work === "subtask") {
        await patch(t.app, `/api/subtasks/${next.body.subtasks[0].id as string}`)
          .set("Cookie", cookies.anna)
          .send({ done: true })
          .expect(200);
      } else if (work === "reminder") {
        await post(t.app, `/api/tasks/${nextId}/reminders`)
          .set("Cookie", cookies.anna)
          .send({ kind: "RELATIVE", offsetMinutes: 60 })
          .expect(201);
      } else {
        await post(t.app, "/api/my-day")
          .set("Cookie", cookies.anna)
          .send({ taskId: nextId })
          .expect(200);
      }
      const refused = await undo("anna", task.id, place);
      expect([work, refused.status, refused.body.code]).toEqual([work, 409, "SERIES_MOVED_ON"]);
      expect(await t.prisma.task.findUnique({ where: { id: nextId } })).not.toBeNull();
    }
  });

  it("is too late an hour after the check-off", async () => {
    const beta = await create("Beta");
    const { place } = await checkOff(beta.id);
    await t.prisma.task.update({
      where: { id: beta.id },
      data: { doneAt: new Date(Date.now() - 2 * 60 * 60 * 1000) },
    });
    expect((await undo("anna", beta.id, place).expect(409)).body.code).toBe("UNDO_TOO_LATE");
    expect((await t.prisma.task.findUnique({ where: { id: beta.id } }))?.done).toBe(true);
  });
});

describe("rights and input of POST /tasks/:id/undo-done", () => {
  it("needs a session, the role „Bearbeiten“ and a done task", async () => {
    const beta = await create("Beta");
    const { place } = await checkOff(beta.id);
    await post(t.app, `/api/tasks/${beta.id}/undo-done`).send(place).expect(401);
    // A stranger learns nothing about the task.
    expect((await undo("fremd", beta.id, place).expect(404)).body.code).toBe("NOT_FOUND");
    expect((await undo("max", beta.id, place).expect(403)).body.code).toBe("FORBIDDEN");
    expect((await t.prisma.task.findUnique({ where: { id: beta.id } }))?.done).toBe(true);
    await undo("anna", beta.id, place).expect(200);
    // Open already: nothing to take back.
    expect((await undo("anna", beta.id, place).expect(400)).body.code).toBe("TASK_NOT_DONE");
  });

  it("refuses a place that is no place", async () => {
    const beta = await create("Beta");
    const { place } = await checkOff(beta.id);
    await undo("anna", beta.id, { ...place, position: -1 }).expect(400);
    await undo("anna", beta.id, { columnId: "keine", position: 0 }).expect(400);
    await undo("anna", beta.id, { ...place, done: false }).expect(400);
  });
});

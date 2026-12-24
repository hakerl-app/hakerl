import { addDays, dateInZone, type TaskDetails, type TaskSummary } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Repetitions (A5, spec 4.2). The date rules themselves are tested in
// packages/shared/src/recurrence.test.ts; here: what happens when a repeating task is checked off.
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access, Chef is the admin.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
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

async function createTask(extra: object = {}): Promise<TaskDetails> {
  const response = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title: "Sicherung prüfen", ...extra })
    .expect(201);
  return response.body as TaskDetails;
}

const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);

async function details(id: string, who: Who = "anna"): Promise<TaskDetails> {
  return (await get(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).expect(200))
    .body as TaskDetails;
}

async function board(): Promise<TaskSummary[]> {
  const response = await get(t.app, `/api/projects/${projectId}/board`)
    .set("Cookie", cookies.anna)
    .expect(200);
  return response.body.tasks as TaskSummary[];
}

/** Checks a task off and returns the task that was created as its successor. */
async function checkOff(id: string, who: Who = "anna"): Promise<TaskDetails> {
  const done = await change(who, id, { done: true }).expect(200);
  const next = (done.body as TaskDetails).nextTask;
  if (!next) throw new Error("Checking off created no next task");
  return details(next.id);
}

// 30 November 2026 is a Monday.
const MONDAY = { date: "2026-11-30", time: null };
const weekly = { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] };

describe("setting a repetition (A5)", () => {
  it("stores the rule on a task with a due date and marks the task as repeating", async () => {
    const task = await createTask({ due: MONDAY });
    const updated = await change("tom", task.id, { recurrence: weekly }).expect(200);
    expect(updated.body).toMatchObject({ recurrence: weekly, recurring: true, nextTask: null });
    expect((await board())[0]).toMatchObject({ recurring: true });
    // Readers see the rule.
    expect((await details(task.id, "max")).recurrence).toEqual(weekly);
  });

  it("needs a due date, which may come in the same request", async () => {
    const task = await createTask();
    const refused = await change("anna", task.id, { recurrence: weekly }).expect(400);
    expect(refused.body).toMatchObject({ code: "RECURRENCE_NEEDS_DUE" });
    const both = await change("anna", task.id, { due: MONDAY, recurrence: weekly }).expect(200);
    expect(both.body).toMatchObject({ dueDate: "2026-11-30", recurrence: weekly });
  });

  it("goes when the due date goes, or when it is taken away", async () => {
    const task = await createTask({ due: MONDAY });
    await change("anna", task.id, { recurrence: weekly }).expect(200);
    const withoutDue = await change("anna", task.id, { due: null }).expect(200);
    expect(withoutDue.body).toMatchObject({ dueDate: null, recurrence: null, recurring: false });

    await change("anna", task.id, { due: MONDAY, recurrence: weekly }).expect(200);
    const removed = await change("anna", task.id, { recurrence: null }).expect(200);
    expect(removed.body).toMatchObject({ dueDate: "2026-11-30", recurrence: null });
    // Without a rule, checking off creates nothing.
    const done = await change("anna", task.id, { done: true }).expect(200);
    expect(done.body.nextTask).toBeNull();
    expect(await board()).toHaveLength(1);
  });

  it("refuses rules that make no sense", async () => {
    const task = await createTask({ due: MONDAY });
    for (const recurrence of [
      { unit: "WEEK", interval: 1, mode: "SCHEDULE" },
      { unit: "WEEK", interval: 0, mode: "SCHEDULE", weekdays: [1] },
      { unit: "MONTH", interval: 1, mode: "COMPLETION", monthly: { kind: "DAY", day: 15 } },
      { unit: "YEAR", interval: 1, mode: "SCHEDULE", yearly: { month: 2, day: 30 } },
      "weekly",
    ]) {
      await change("anna", task.id, { recurrence }).expect(400);
    }
    expect((await details(task.id)).recurrence).toBeNull();
  });

  it("is a change of the task: not for readers, not for strangers", async () => {
    const task = await createTask({ due: MONDAY });
    await change("max", task.id, { recurrence: weekly }).expect(403);
    await change("fremd", task.id, { recurrence: weekly }).expect(404);
    await change("chef", task.id, { recurrence: weekly }).expect(404);
    await patch(t.app, `/api/tasks/${task.id}`).send({ recurrence: weekly }).expect(401);
    expect((await details(task.id)).recurrence).toBeNull();
  });
});

describe("checking off a repeating task creates the next one at once (A5, SPEC 4.2)", () => {
  it("copies title, description, labels and people; the checklist is open again", async () => {
    const label = await post(t.app, "/api/labels")
      .set("Cookie", cookies.anna)
      .send({ name: "Wartung", color: "blau" })
      .expect(201);
    const task = await createTask({
      description: "**Monatlich** prüfen",
      due: MONDAY,
      priority: "HIGH",
      starred: true,
      assigneeIds: [ids.tom],
    });
    await change("anna", task.id, { labelIds: [label.body.id], recurrence: weekly }).expect(200);
    for (const title of ["Protokoll lesen", "Rücksicherung testen"]) {
      await post(t.app, `/api/tasks/${task.id}/subtasks`)
        .set("Cookie", cookies.anna)
        .send({ title })
        .expect(201);
    }
    const withSubtasks = await details(task.id);
    await patch(t.app, `/api/subtasks/${withSubtasks.subtasks[0]?.id ?? ""}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    await post(t.app, `/api/tasks/${task.id}/comments`)
      .set("Cookie", cookies.anna)
      .send({ body: "Bleibt bei der alten Aufgabe." })
      .expect(201);

    const done = await change("tom", task.id, { done: true }).expect(200);
    // The done task stays, without its rule, and points to its successor.
    expect(done.body).toMatchObject({
      id: task.id,
      done: true,
      recurrence: null,
      recurring: false,
      dueDate: "2026-11-30",
      subtaskCount: 2,
      subtaskDoneCount: 1,
      commentCount: 1,
    });
    const next = await details(done.body.nextTask.id);
    expect(done.body.nextTask).toEqual({ id: next.id, dueDate: "2026-12-07" });
    expect(next).toMatchObject({
      projectId,
      columnId: task.columnId,
      title: "Sicherung prüfen",
      description: "**Monatlich** prüfen",
      done: false,
      doneAt: null,
      dueDate: "2026-12-07",
      dueAt: null,
      priority: "HIGH",
      starred: true,
      assignees: [{ id: ids.tom }],
      labels: [{ name: "Wartung" }],
      subtaskCount: 2,
      subtaskDoneCount: 0,
      commentCount: 0,
      attachmentCount: 0,
      recurrence: weekly,
      recurring: true,
      nextTask: null,
      // The creator of the series stays the creator.
      creator: { id: ids.anna },
    });
    expect(next.subtasks.map((subtask) => [subtask.title, subtask.done])).toEqual([
      ["Protokoll lesen", false],
      ["Rücksicherung testen", false],
    ]);
    // Both are on the board: the done one and the new one behind it.
    expect((await board()).map((entry) => [entry.id, entry.done])).toEqual([
      [task.id, true],
      [next.id, false],
    ]);
  });

  it("goes on from task to task as one series", async () => {
    const task = await createTask({ due: MONDAY });
    await change("anna", task.id, {
      recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1, 4] },
    }).expect(200);
    const second = await checkOff(task.id);
    const third = await checkOff(second.id);
    const fourth = await checkOff(third.id);
    expect([second, third, fourth].map((entry) => entry.dueDate)).toEqual([
      "2026-12-03",
      "2026-12-07",
      "2026-12-10",
    ]);
    const rows = await t.prisma.task.findMany({ select: { seriesId: true } });
    expect(new Set(rows.map((row) => row.seriesId))).toEqual(new Set([task.id]));
  });

  it("never creates a second copy when the done task is opened and checked off again", async () => {
    const task = await createTask({ due: MONDAY });
    await change("anna", task.id, { recurrence: weekly }).expect(200);
    const next = await checkOff(task.id);
    await change("anna", task.id, { done: false }).expect(200);
    const again = await change("anna", task.id, { done: true }).expect(200);
    // The link to the successor stays; no further task appears.
    expect(again.body.nextTask).toEqual({ id: next.id, dueDate: "2026-12-07" });
    expect(await board()).toHaveLength(2);
  });

  it("counts from the due date even when the task is checked off late", async () => {
    // Due long ago; done today. "Nach Plan" goes by the plan.
    const task = await createTask({ due: { date: "2026-01-05", time: null } });
    await change("anna", task.id, { recurrence: weekly }).expect(200);
    expect((await checkOff(task.id)).dueDate).toBe("2026-01-12");
  });

  it("uses the last day of the month when the day does not exist", async () => {
    const task = await createTask({ due: { date: "2027-01-31", time: null } });
    await change("anna", task.id, {
      recurrence: {
        unit: "MONTH",
        interval: 1,
        mode: "SCHEDULE",
        monthly: { kind: "DAY", day: 31 },
      },
    }).expect(200);
    const february = await checkOff(task.id);
    expect(february.dueDate).toBe("2027-02-28");
    expect((await checkOff(february.id)).dueDate).toBe("2027-03-31");
  });

  it("skips no month when the due date was moved past the end of the month", async () => {
    const task = await createTask({ due: { date: "2027-01-31", time: null } });
    await change("anna", task.id, {
      recurrence: {
        unit: "MONTH",
        interval: 1,
        mode: "SCHEDULE",
        monthly: { kind: "DAY", day: 31 },
      },
    }).expect(200);
    // The 31st is a Sunday; the task is moved to Monday and done then.
    await change("anna", task.id, { due: { date: "2027-02-01", time: null } }).expect(200);
    expect((await checkOff(task.id)).dueDate).toBe("2027-02-28");
  });

  it("keeps the time of day across the clock change", async () => {
    // Saturday 27 March 2027, 10:00 in Vienna; the clocks go forward the night after.
    const task = await createTask({ due: { date: "2027-03-27", time: "10:00" } });
    expect(task.dueAt).toBe("2027-03-27T09:00:00.000Z");
    await change("anna", task.id, {
      recurrence: { unit: "DAY", interval: 1, mode: "SCHEDULE" },
    }).expect(200);
    const sunday = await checkOff(task.id);
    // Still 10:00 on the clocks, which is now 08:00 UTC.
    expect(sunday).toMatchObject({ dueDate: "2027-03-28", dueAt: "2027-03-28T08:00:00.000Z" });
  });

  it("keeps the time of day for a person who lives in another time zone", async () => {
    const livesIn = async (who: Who, timezone: string) => {
      await patch(t.app, "/api/profile").set("Cookie", cookies[who]).send({ timezone }).expect(200);
      cookies[who] = await t.login(`${who}@example.com`);
    };
    const daily = { unit: "DAY", interval: 1, mode: "SCHEDULE" };

    // Anna sets Monday 17:00 in Vienna. For Tom in Tokyo that moment is Tuesday 01:00.
    await livesIn("tom", "Asia/Tokyo");
    const evening = await createTask({ due: { date: "2026-11-30", time: "17:00" } });
    expect(evening.dueAt).toBe("2026-11-30T16:00:00.000Z");
    await change("anna", evening.id, { recurrence: daily }).expect(200);
    // One day later, not the same moment again.
    expect(await checkOff(evening.id, "tom")).toMatchObject({
      dueDate: "2026-12-01",
      dueAt: "2026-12-01T16:00:00.000Z",
    });

    // Weekly on Monday: the next Monday at 17:00 in Vienna, not the Sunday.
    const monday = await createTask({ due: { date: "2026-11-30", time: "17:00" } });
    await change("anna", monday.id, { recurrence: weekly }).expect(200);
    expect(await checkOff(monday.id, "tom")).toMatchObject({
      dueDate: "2026-12-07",
      dueAt: "2026-12-07T16:00:00.000Z",
    });

    // Half past midnight in Vienna is the evening before in New York.
    await livesIn("tom", "America/New_York");
    const night = await createTask({ due: { date: "2026-11-30", time: "00:30" } });
    expect(night.dueAt).toBe("2026-11-29T23:30:00.000Z");
    await change("anna", night.id, { recurrence: daily }).expect(200);
    expect(await checkOff(night.id, "tom")).toMatchObject({
      dueDate: "2026-12-01",
      dueAt: "2026-11-30T23:30:00.000Z",
    });
  });

  it("creates one next task when several requests check off at the same moment", async () => {
    for (let round = 0; round < 5; round += 1) {
      const task = await createTask({ title: `Runde ${String(round)}`, due: MONDAY });
      await change("anna", task.id, { recurrence: weekly }).expect(200);
      const answers = await Promise.all([
        change("anna", task.id, { done: true }),
        change("tom", task.id, { done: true }),
        change("anna", task.id, { done: true }),
        change("tom", task.id, { done: true }),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);

      const copies = (await board()).filter(
        (entry) => entry.title === task.title && entry.id !== task.id,
      );
      expect(copies).toHaveLength(1);
      expect(copies[0]).toMatchObject({ dueDate: "2026-12-07", done: false, recurring: true });
      // The done task points to that one copy and repeats no more.
      const done = await details(task.id);
      expect(done.nextTask).toEqual({ id: copies[0]?.id, dueDate: "2026-12-07" });
      expect(done.recurrence).toBeNull();
    }
  });

  it("works together with archiving in one step", async () => {
    const task = await createTask({ due: MONDAY });
    await change("anna", task.id, { recurrence: weekly }).expect(200);
    const done = await change("anna", task.id, { done: true, archived: true }).expect(200);
    expect(done.body.archivedAt).toEqual(expect.any(String));
    // The old task is in the archive, the new one on the board.
    expect((await board()).map((entry) => entry.id)).toEqual([done.body.nextTask.id]);
  });
});

describe("after completion: counted from the day of checking off (A5, SPEC 4.2)", () => {
  it("adds the interval to today, in the time zone of the person who checks off", async () => {
    await patch(t.app, "/api/profile")
      .set("Cookie", cookies.tom)
      .send({ timezone: "Pacific/Kiritimati" })
      .expect(200);
    cookies.tom = await t.login("tom@example.com");
    const task = await createTask({ due: { date: "2026-01-05", time: null } });
    await change("anna", task.id, {
      recurrence: { unit: "DAY", interval: 10, mode: "COMPLETION" },
    }).expect(200);

    // Tom's day is up to 14 hours ahead of UTC.
    const before = dateInZone(new Date(), "Pacific/Kiritimati");
    const next = await checkOff(task.id, "tom");
    const after = dateInZone(new Date(), "Pacific/Kiritimati");
    expect([addDays(before, 10), addDays(after, 10)]).toContain(next.dueDate);
    expect(next.recurrence).toMatchObject({ mode: "COMPLETION", interval: 10 });
  });
});

describe("end date (A5, SPEC 4.2)", () => {
  it("ends the series: no task after the end date", async () => {
    const task = await createTask({ due: MONDAY });
    await change("anna", task.id, { recurrence: { ...weekly, endDate: "2026-12-07" } }).expect(200);
    const last = await checkOff(task.id);
    expect(last.dueDate).toBe("2026-12-07");

    const done = await change("anna", last.id, { done: true }).expect(200);
    expect(done.body).toMatchObject({ done: true, nextTask: null });
    expect(await board()).toHaveLength(2);
  });

  it("ends the series at the last day of the calendar", async () => {
    const task = await createTask({ due: { date: "9999-12-31", time: null } });
    await change("anna", task.id, {
      recurrence: { unit: "DAY", interval: 1, mode: "SCHEDULE" },
    }).expect(200);
    const done = await change("anna", task.id, { done: true }).expect(200);
    expect(done.body).toMatchObject({ done: true, nextTask: null });
    expect(await board()).toHaveLength(1);
  });
});

describe("reminders of a repeating task (A5, SPEC 4.2)", () => {
  it("sets reminders before the due date anew for the next task, for each owner", async () => {
    const task = await createTask({ due: { date: "2026-11-30", time: "14:00" } });
    await change("anna", task.id, { recurrence: weekly }).expect(200);
    const remind = (who: Who, body: object) =>
      post(t.app, `/api/tasks/${task.id}/reminders`).set("Cookie", cookies[who]).send(body);
    await remind("anna", { kind: "RELATIVE", offsetMinutes: 60 }).expect(201);
    await remind("max", { kind: "RELATIVE", offsetMinutes: 24 * 60 }).expect(201);
    await remind("anna", { kind: "ABSOLUTE", at: { date: "2030-01-01", time: "09:00" } }).expect(
      201,
    );

    const next = await checkOff(task.id);
    const reminders = async (who: Who) =>
      (await get(t.app, `/api/tasks/${next.id}/reminders`).set("Cookie", cookies[who]).expect(200))
        .body as { kind: string; offsetMinutes: number; remindAt: string }[];
    // Due 7 December 14:00 Vienna = 13:00 UTC.
    expect(await reminders("anna")).toMatchObject([
      { kind: "RELATIVE", offsetMinutes: 60, remindAt: "2026-12-07T12:00:00.000Z" },
    ]);
    expect(await reminders("max")).toMatchObject([
      { kind: "RELATIVE", offsetMinutes: 1440, remindAt: "2026-12-06T13:00:00.000Z" },
    ]);
    expect(await reminders("tom")).toEqual([]);
    // The old task keeps its reminders; the one at a fixed time is not copied.
    expect(await t.prisma.reminder.count({ where: { taskId: task.id } })).toBe(3);
    expect(await t.prisma.reminder.count({ where: { taskId: next.id } })).toBe(2);
  });
});

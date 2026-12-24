import type { ExportFile, TaskDetails, TaskSummary } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CSV_HEADERS } from "../src/export/export.service.js";
import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The start of a task (A3, spec 4.11): a day, never after the day of the due date.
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
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Website", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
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

const create = (body: object, who: Who = "anna") =>
  post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies[who])
    .send({ title: "Texte schreiben", ...body });
const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);
const board = async (id = projectId) =>
  (await get(t.app, `/api/projects/${id}/board`).set("Cookie", cookies.anna).expect(200)).body
    .tasks as TaskSummary[];

describe("the start of a task (A3)", () => {
  it("is set, shown on the board, changed and removed", async () => {
    const task = (
      await create({ due: { date: "2026-12-10", time: "16:00" }, start: "2026-12-01" }).expect(201)
    ).body as TaskDetails;
    expect(task.startDate).toBe("2026-12-01");
    expect((await board())[0]?.startDate).toBe("2026-12-01");
    // On the day of the due date is fine, with a time too.
    expect((await change("tom", task.id, { start: "2026-12-10" }).expect(200)).body).toMatchObject({
      startDate: "2026-12-10",
    });
    expect((await change("anna", task.id, { start: null }).expect(200)).body.startDate).toBeNull();
  });

  it("never lies after the day of the due date", async () => {
    const refused = await create({
      due: { date: "2026-12-10", time: null },
      start: "2026-12-11",
    }).expect(400);
    expect(refused.body).toMatchObject({ code: "START_AFTER_DUE" });
    const task = (
      await create({ due: { date: "2026-12-10", time: null }, start: "2026-12-05" }).expect(201)
    ).body as TaskDetails;
    expect((await change("anna", task.id, { start: "2026-12-11" }).expect(400)).body).toMatchObject(
      { code: "START_AFTER_DUE" },
    );
    // A due date before the start is refused the same way; both at once are judged together.
    await change("anna", task.id, { due: { date: "2026-12-04", time: null } }).expect(400);
    await change("anna", task.id, {
      due: { date: "2026-12-04", time: null },
      start: "2026-12-01",
    }).expect(200);
    // Without a due date the start stays.
    expect((await change("anna", task.id, { due: null }).expect(200)).body).toMatchObject({
      dueDate: null,
      startDate: "2026-12-01",
    });
    // A start that is no day is refused.
    await change("anna", task.id, { start: "2026-02-30" }).expect(400);
  });

  it("is judged against the day of a due time on the clocks of who changes it", async () => {
    // Anna in Vienna: due 10 December, 23:30. In Tokyo that is already the 11th.
    const task = (await create({ due: { date: "2026-12-10", time: "23:30" } }).expect(201))
      .body as TaskDetails;
    await t.prisma.user.update({ where: { id: ids.tom }, data: { timezone: "Asia/Tokyo" } });
    expect((await change("tom", task.id, { start: "2026-12-11" }).expect(200)).body).toMatchObject({
      startDate: "2026-12-11",
    });
    // For Anna the 11th lies after her due date.
    await change("anna", task.id, { start: "2026-12-11" }).expect(400);
  });

  it("is changed only with „Bearbeiten“; a stranger finds nothing", async () => {
    const task = (await create({}).expect(201)).body as TaskDetails;
    await change("max", task.id, { start: "2026-12-01" }).expect(403);
    await change("fremd", task.id, { start: "2026-12-01" }).expect(404);
    await patch(t.app, `/api/tasks/${task.id}`).send({ start: "2026-12-01" }).expect(401);
    await create({ start: "2026-12-01" }, "max").expect(403);
    expect((await board())[0]?.startDate).toBeNull();
  });

  it("keeps its distance to the due date in the next task of a repetition", async () => {
    const task = (
      await create({ due: { date: "2026-12-07", time: null }, start: "2026-12-03" }).expect(201)
    ).body as TaskDetails;
    await change("anna", task.id, {
      recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] },
    }).expect(200);
    const done = (await change("anna", task.id, { done: true }).expect(200)).body as TaskDetails;
    const next = (await board()).find((entry) => entry.id === done.nextTask?.id);
    expect(next).toMatchObject({ dueDate: "2026-12-14", startDate: "2026-12-10" });
  });

  it("comes along in a copy with the due dates, and in the export", async () => {
    await create({ due: { date: "2026-12-10", time: null }, start: "2026-12-01" }).expect(201);
    const withDates = (
      await post(t.app, `/api/projects/${projectId}/copy`)
        .set("Cookie", cookies.anna)
        .send({ name: "Kopie", dueDates: true })
        .expect(201)
    ).body.id as string;
    expect((await board(withDates))[0]).toMatchObject({ startDate: "2026-12-01" });
    const without = (
      await post(t.app, `/api/projects/${projectId}/copy`)
        .set("Cookie", cookies.anna)
        .send({ name: "Ohne Termine" })
        .expect(201)
    ).body.id as string;
    expect((await board(without))[0]).toMatchObject({ startDate: null, dueDate: null });

    const file = (
      await get(t.app, `/api/export?format=json`).set("Cookie", cookies.max).expect(200)
    ).text;
    const exported = JSON.parse(file) as ExportFile;
    const website = exported.projects.find((entry) => entry.name === "Website");
    expect(website?.tasks[0]).toMatchObject({ startDate: "2026-12-01", dueDate: "2026-12-10" });
    expect(CSV_HEADERS.de.indexOf("Start")).toBe(CSV_HEADERS.de.indexOf("Fällig am") - 1);
    const csv = (await get(t.app, `/api/export?format=csv`).set("Cookie", cookies.max).expect(200))
      .text;
    const row = csv
      .split("\r\n")
      .map((line) => line.split(";"))
      .find((cells) => cells[0] === "Website");
    expect(row?.[CSV_HEADERS.de.indexOf("Start")]).toBe("2026-12-01");
  });
});

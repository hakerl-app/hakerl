import type { ExportFile, TaskDetails, TaskSummary } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The progress of a task in percent (A18, spec 4.11): set by hand in steps of ten,
// or from the checklist; done is 100. Cast: Anna owns, Max reads, Tom edits, Fremd nothing.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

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
  taskId = (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Texte schreiben" })
      .expect(201)
  ).body.id as string;
});

afterAll(async () => {
  await t.close();
});

const change = (who: Who, changes: object) =>
  patch(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies[who]).send(changes);
const onBoard = async () =>
  (
    (await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies.max).expect(200))
      .body.tasks as TaskSummary[]
  )[0];

describe("the progress of a task (A18)", () => {
  it("comes from the checklist until it is set by hand, and goes back to it", async () => {
    expect(await onBoard()).toMatchObject({ progress: 0, progressSet: false });
    for (const title of ["Startseite", "Leistungen", "Kontakt"]) {
      await post(t.app, `/api/tasks/${taskId}/subtasks`)
        .set("Cookie", cookies.anna)
        .send({ title })
        .expect(201);
    }
    const task = (await get(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(200))
      .body as TaskDetails;
    await patch(t.app, `/api/subtasks/${task.subtasks[0]?.id ?? ""}`)
      .set("Cookie", cookies.anna)
      .send({ done: true })
      .expect(200);
    expect(await onBoard()).toMatchObject({ progress: 33, progressSet: false });

    const set = (await change("tom", { progress: 70 }).expect(200)).body as TaskDetails;
    expect(set).toMatchObject({ progress: 70, progressSet: true });
    expect(await onBoard()).toMatchObject({ progress: 70, progressSet: true });
    await change("anna", { progress: null }).expect(200);
    expect(await onBoard()).toMatchObject({ progress: 33, progressSet: false });
  });

  it("is 100 while done and keeps what was set for when the task opens again", async () => {
    await change("anna", { progress: 40 }).expect(200);
    expect((await change("anna", { done: true }).expect(200)).body).toMatchObject({
      progress: 100,
      progressSet: true,
    });
    expect((await change("anna", { done: false }).expect(200)).body).toMatchObject({
      progress: 40,
    });
  });

  it("takes steps of ten from 0 to 100 only", async () => {
    for (const progress of [5, 101, -10, "50"]) {
      await change("anna", { progress }).expect(400);
    }
    await change("anna", { progress: 0 }).expect(200);
    await change("anna", { progress: 100 }).expect(200);
    expect(await onBoard()).toMatchObject({ progress: 100, done: false });
  });

  it("is set only with „Bearbeiten“; a stranger finds nothing", async () => {
    await change("max", { progress: 50 }).expect(403);
    await change("fremd", { progress: 50 }).expect(404);
    await patch(t.app, `/api/tasks/${taskId}`).send({ progress: 50 }).expect(401);
    expect(await onBoard()).toMatchObject({ progress: 0, progressSet: false });
  });

  it("stands in the export", async () => {
    await change("anna", { progress: 60 }).expect(200);
    const text = (
      await get(t.app, "/api/export?format=json").set("Cookie", cookies.max).expect(200)
    ).text;
    const file = JSON.parse(text) as ExportFile;
    const website = file.projects.find((entry) => entry.name === "Website");
    expect(website?.tasks[0]).toMatchObject({ progress: 60, progressSet: true });
  });
});

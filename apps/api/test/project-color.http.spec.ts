import type {
  DataExport,
  ExportFile,
  MyDayInfo,
  ProjectInfo,
  SearchResult,
  ViewTask,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The colour of a project (C15, plan step 6): set with "Bearbeiten", along
// with copy, template and export, and in every row across projects. Cast: Anna owns a private
// project that Max reads and Tom edits; Fremd has no access.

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
  projectId = (project.body as ProjectInfo).id;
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

const paint = (who: Who, body: object, id = projectId) =>
  patch(t.app, `/api/projects/${id}`).set("Cookie", cookies[who]).send(body);
async function project(who: Who, id = projectId): Promise<ProjectInfo> {
  return (await get(t.app, `/api/projects/${id}`).set("Cookie", cookies[who]).expect(200))
    .body as ProjectInfo;
}
/** Keeps the project as a template; the answer is the list of templates. */
async function keep(name: string): Promise<string> {
  const list = (
    await post(t.app, "/api/project-templates")
      .set("Cookie", cookies.anna)
      .send({ projectId, name })
      .expect(201)
  ).body as { id: string; name: string }[];
  const found = list.find((entry) => entry.name === name);
  if (!found) throw new Error("The new template is missing from the answer");
  return found.id;
}

describe("the colour of a project (C15)", () => {
  it("starts without one, is set, changed and taken off with „Bearbeiten“, and every reader sees it", async () => {
    expect((await project("anna")).color).toBeNull();
    const set = await paint("tom", { color: "violett" }).expect(200);
    expect((set.body as ProjectInfo).color).toBe("violett");
    await paint("anna", { color: "gruen" }).expect(200);
    expect((await project("max")).color).toBe("gruen");
    const list = (await get(t.app, "/api/projects").set("Cookie", cookies.max).expect(200))
      .body as ProjectInfo[];
    expect(list.find((entry) => entry.id === projectId)?.color).toBe("gruen");
    await paint("anna", { color: null }).expect(200);
    expect((await project("anna")).color).toBeNull();
  });

  it("needs a session and „Bearbeiten“, and a project that is not archived", async () => {
    await patch(t.app, `/api/projects/${projectId}`).send({ color: "blau" }).expect(401);
    await paint("max", { color: "blau" }).expect(403);
    await paint("fremd", { color: "blau" }).expect(404);
    await post(t.app, `/api/projects/${projectId}/archive`).set("Cookie", cookies.anna).expect(200);
    expect((await paint("anna", { color: "blau" }).expect(409)).body).toMatchObject({
      code: "PROJECT_ARCHIVED",
    });
  });

  it("takes only the four colours: no red, nothing unknown, and not on the inbox", async () => {
    for (const color of ["rot", "pink", "Blau", "", 3]) {
      await paint("anna", { color }).expect(400);
    }
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Rot", visibility: "PRIVATE", color: "rot" })
      .expect(400);
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body as {
      id: string;
    };
    expect((await paint("anna", { color: "blau" }, inbox.id).expect(400)).body).toMatchObject({
      code: "INBOX_FIXED",
    });
    // The database holds no other name, whichever way a project comes about.
    await expect(
      t.prisma.project.update({ where: { id: projectId }, data: { color: "rot" } }),
    ).rejects.toThrow();
  });

  it("is chosen when a project or a list is made", async () => {
    const made = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Einkauf", visibility: "PRIVATE", kind: "LIST", color: "bernstein" })
      .expect(201);
    expect((made.body as ProjectInfo).color).toBe("bernstein");
    expect((await project("anna", (made.body as ProjectInfo).id)).color).toBe("bernstein");
  });

  it("goes along with a copy, a project template, the export and the information about one's data", async () => {
    await paint("anna", { color: "violett" }).expect(200);

    const copy = await post(t.app, `/api/projects/${projectId}/copy`)
      .set("Cookie", cookies.anna)
      .send({ name: "Kopie" })
      .expect(201);
    expect((await project("anna", (copy.body as ProjectInfo).id)).color).toBe("violett");

    const template = await keep("Mit Farbe");
    const applied = await post(t.app, `/api/project-templates/${template}/apply`)
      .set("Cookie", cookies.anna)
      .send({ name: "Aus Vorlage", start: "2026-12-07" })
      .expect(201);
    expect((applied.body as ProjectInfo).color).toBe("violett");

    const file = (
      await get(t.app, "/api/export?format=json").set("Cookie", cookies.anna).expect(200)
    ).body as ExportFile;
    expect(file.projects.find((entry) => entry.name === "Kunden-Onboarding")?.color).toBe(
      "violett",
    );

    const data = JSON.parse(
      (await get(t.app, "/api/me/data-export").set("Cookie", cookies.anna).expect(200)).text,
    ) as DataExport;
    expect(data.projects.find((entry) => entry.id === projectId)?.color).toBe("violett");
  });

  it("applies a project template saved before colours existed, without one", async () => {
    const id = await keep("Alt");
    const row = await t.prisma.projectTemplate.findUniqueOrThrow({ where: { id } });
    const { color: _gone, ...content } = row.content as { color?: unknown };
    await t.prisma.projectTemplate.update({ where: { id }, data: { content } });
    const applied = await post(t.app, `/api/project-templates/${id}/apply`)
      .set("Cookie", cookies.anna)
      .send({ name: "Aus alter Vorlage", start: "2026-12-07" })
      .expect(201);
    expect((applied.body as ProjectInfo).color).toBeNull();
  });

  it("comes with every task in the views, „Mein Tag“ and the search, also for a reader", async () => {
    await paint("anna", { color: "blau" }).expect(200);
    const task = await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Router tauschen", due: { date: "2026-12-10" }, assigneeIds: [ids.max] })
      .expect(201);
    const taskId = (task.body as { id: string }).id;

    for (const who of ["anna", "max"] as const) {
      const planned = (
        await get(t.app, "/api/views/planned").set("Cookie", cookies[who]).expect(200)
      ).body as ViewTask[];
      expect(planned.find((entry) => entry.id === taskId)?.projectColor, who).toBe("blau");
      const found = (
        await get(t.app, "/api/search")
          .query({ q: "Router" })
          .set("Cookie", cookies[who])
          .expect(200)
      ).body as SearchResult;
      expect(found.tasks.find((hit) => hit.task.id === taskId)?.task.projectColor, who).toBe(
        "blau",
      );
    }
    await post(t.app, "/api/my-day").set("Cookie", cookies.max).send({ taskId }).expect(200);
    const day = (await get(t.app, "/api/my-day").set("Cookie", cookies.max).expect(200))
      .body as MyDayInfo;
    expect(day.tasks.find((entry) => entry.id === taskId)?.projectColor).toBe("blau");

    // Without a colour the rows say so with null.
    await paint("anna", { color: null }).expect(200);
    const again = (await get(t.app, "/api/views/planned").set("Cookie", cookies.max).expect(200))
      .body as ViewTask[];
    expect(again.find((entry) => entry.id === taskId)?.projectColor).toBeNull();
  });
});

import { type BulkResult, PLACEMENTS_MAX, type TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RemindersService } from "../src/reminders/reminders.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// A task in further projects than its own (A17, spec 4.19, plan
// step 12): the role at the task is the strongest of its projects; the trash, moving and the
// archive need its own project; readers of a further project never learn of its own project.
// Cast: Anna owns "Onboarding" (the home project), which Lena may read. Max owns "Vertrieb",
// which Anna may edit and Tom may read. Tom owns "Technik", which Anna and Max may edit.
// Sara has no access to anything.

type Who = "anna" | "max" | "lena" | "tom" | "sara";

let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"home" | "sales" | "tech", string>;
let taskId: string;

const as = (who: Who) => ({
  get: (path: string) => get(t.app, path).set("Cookie", cookies[who]),
  post: (path: string, body: object = {}) =>
    post(t.app, path).set("Cookie", cookies[who]).send(body),
  patch: (path: string, body: object) => patch(t.app, path).set("Cookie", cookies[who]).send(body),
  put: (path: string, body: object = {}) => put(t.app, path).set("Cookie", cookies[who]).send(body),
  del: (path: string) => del(t.app, path).set("Cookie", cookies[who]),
});
const place = (who: Who, projectId: string, extra: object = {}, id = taskId) =>
  as(who).post(`/api/tasks/${id}/projects`, { projectId, ...extra });
const unplace = (who: Who, projectId: string, id = taskId) =>
  as(who).del(`/api/tasks/${id}/projects/${projectId}`);
const details = async (who: Who, id = taskId) =>
  (await as(who).get(`/api/tasks/${id}`).expect(200)).body as TaskDetails;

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
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  const names: Record<Who, string> = {
    anna: "Anna Kern",
    max: "Max Steiner",
    lena: "Lena Berg",
    tom: "Tom Huber",
    sara: "Sara Vogel",
  };
  for (const who of Object.keys(names) as Who[]) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: names[who] })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projects.home = await project("anna", "Onboarding", [["lena", "READ"]]);
  projects.sales = await project("max", "Vertrieb", [
    ["anna", "EDIT"],
    ["tom", "READ"],
  ]);
  projects.tech = await project("tom", "Technik", [
    ["anna", "EDIT"],
    ["max", "EDIT"],
  ]);
  taskId = (
    await as("anna")
      .post(`/api/projects/${projects.home}/tasks`, { title: "Router tauschen" })
      .expect(201)
  ).body.id as string;
  // The shares told everybody of their projects; the tests count what comes after.
  await t.prisma.notification.deleteMany();
});

afterAll(async () => {
  await t.close();
});

describe("a task in further projects (A17)", () => {
  it("needs a sign-in, and a stranger finds no task", async () => {
    await post(t.app, `/api/tasks/${taskId}/projects`)
      .send({ projectId: projects.sales })
      .expect(401);
    await del(t.app, `/api/tasks/${taskId}/projects/${projects.sales}`).expect(401);
    await place("sara", projects.sales).expect(404);
    await place("anna", projects.sales).expect(201);
    await unplace("sara", projects.sales).expect(404);
    await as("sara").get(`/api/tasks/${taskId}`).expect(404);
    expect(await t.prisma.taskPlacement.count()).toBe(1);
  });

  it("stands in a further project, and its readers see it there without its own project", async () => {
    const placed = (await place("anna", projects.sales).expect(201)).body as TaskDetails;
    expect(placed.alsoIn).toEqual([{ id: projects.sales, name: "Vertrieb", color: null }]);
    expect(placed.homeRole).toBeUndefined();
    expect(placed.projectName).toBe("Onboarding");

    // Tom reads "Vertrieb" only: the task is there for him, its own project is not named.
    const seen = await details("tom");
    expect(seen).toMatchObject({
      projectId: projects.sales,
      projectName: "Vertrieb",
      role: "READ",
      homeRole: null,
    });
    expect(seen.alsoIn).toBeUndefined();
    expect(JSON.stringify(seen)).not.toContain("Onboarding");
    expect(JSON.stringify(seen)).not.toContain(projects.home);
    // Lena reads the home project only: she sees the task, but not "Vertrieb".
    const lena = await details("lena");
    expect(lena.projectName).toBe("Onboarding");
    expect(lena.alsoIn).toBeUndefined();
    // Max owns "Vertrieb": the strongest role counts, he may edit the task.
    expect(await details("max")).toMatchObject({ role: "OWNER", homeRole: null });
    await as("max").patch(`/api/tasks/${taskId}`, { title: "Router tauschen (Max)" }).expect(200);
    await as("tom").patch(`/api/tasks/${taskId}`, { title: "Nein" }).expect(403);
  });

  it("needs edit rights at the task and in the other project", async () => {
    // Lena may only read the task; Tom may only read "Vertrieb".
    await place("lena", projects.tech).expect(403);
    await place("anna", projects.sales).expect(201);
    await place("tom", projects.tech).expect(403);
    // Max may edit the task through "Vertrieb", and edits "Technik".
    await place("max", projects.tech).expect(201);
    expect((await details("anna")).alsoIn?.map((entry) => entry.name)).toEqual([
      "Vertrieb",
      "Technik",
    ]);
    // Never twice, never the own project, never an inbox, never a column of another project.
    await place("anna", projects.sales).expect(409);
    expect((await place("anna", projects.home).expect(409)).body.code).toBe("ALREADY_IN_PROJECT");
    const inbox = (await as("anna").get("/api/inbox").expect(200)).body as { id: string };
    expect((await place("anna", inbox.id).expect(400)).body.code).toBe("CANNOT_PLACE_HERE");
    const other = (await as("anna").get(`/api/projects/${projects.home}/board`).expect(200)).body
      .columns[0].id as string;
    await unplace("anna", projects.sales).expect(204);
    await place("anna", projects.sales, { columnId: other }).expect(400);
  });

  it("goes into a chosen column, else the first open one, a done task into the done column", async () => {
    const columns = (await as("anna").get(`/api/projects/${projects.sales}/board`).expect(200)).body
      .columns as { id: string; name: string; done: boolean }[];
    const second = columns[1];
    if (!second) throw new Error("The project has one column only");
    await place("anna", projects.sales, { columnId: second.id }).expect(201);
    const stored = await t.prisma.taskPlacement.findFirstOrThrow({ where: { taskId } });
    expect(stored).toMatchObject({ columnId: second.id, addedById: ids.anna });

    const done = (
      await as("anna")
        .post(`/api/projects/${projects.home}/tasks`, { title: "Erledigt" })
        .expect(201)
    ).body.id as string;
    await as("anna").patch(`/api/tasks/${done}`, { done: true }).expect(200);
    await place("anna", projects.tech, {}, done).expect(201);
    const techColumns = (await as("tom").get(`/api/projects/${projects.tech}/board`).expect(200))
      .body.columns as { id: string; done: boolean }[];
    const doneColumn = techColumns.find((column) => column.done);
    const placedDone = await t.prisma.taskPlacement.findFirstOrThrow({ where: { taskId: done } });
    expect(placedDone.columnId).toBe(doneColumn?.id ?? techColumns[0]?.id);
  });

  it(`stands in at most ${String(PLACEMENTS_MAX)} further projects`, async () => {
    const more: string[] = [];
    for (let index = 0; index < PLACEMENTS_MAX + 1; index += 1) {
      more.push(await project("anna", `Projekt ${String(index)}`, []));
    }
    for (const id of more.slice(0, PLACEMENTS_MAX)) await place("anna", id).expect(201);
    const refused = await place("anna", more[PLACEMENTS_MAX] ?? "").expect(409);
    expect(refused.body.code).toBe("TOO_MANY_PROJECTS");
  });

  it("is taken out by whoever edits the task or that project", async () => {
    await place("anna", projects.tech).expect(201);
    // Lena only reads the task and has no role in "Technik"; Sara sees nothing.
    await unplace("lena", projects.tech).expect(403);
    // Tom owns "Technik": it is his board, though he cannot edit the task otherwise.
    await unplace("tom", projects.tech).expect(204);
    await unplace("tom", projects.tech).expect(404);
    await place("anna", projects.sales).expect(201);
    await unplace("anna", projects.sales).expect(204);
    expect(await t.prisma.taskPlacement.count()).toBe(0);
  });

  it("keeps the trash, moving and the archive to the task's own project", async () => {
    await place("anna", projects.sales).expect(201);
    await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200);
    // Max edits the task through "Vertrieb", but not its own project.
    const archived = await as("max").patch(`/api/tasks/${taskId}`, { archived: true }).expect(403);
    expect(archived.body.code).toBe("NEEDS_HOME_PROJECT");
    await as("max").patch(`/api/tasks/${taskId}`, { projectId: projects.tech }).expect(403);
    const trashed = await as("max").del(`/api/tasks/${taskId}`).expect(403);
    expect(trashed.body.code).toBe("NEEDS_HOME_PROJECT");
    expect(await t.prisma.task.count({ where: { deletedAt: { not: null } } })).toBe(0);
    // Anna, owner of the home project, may.
    await as("anna").patch(`/api/tasks/${taskId}`, { archived: true }).expect(200);
    await as("anna").patch(`/api/tasks/${taskId}`, { archived: false }).expect(200);
    await as("anna").del(`/api/tasks/${taskId}`).expect(204);
  });

  it("makes a further project the home project when the task moves there", async () => {
    await place("anna", projects.tech).expect(201);
    await place("anna", projects.sales).expect(201);
    await as("anna").patch(`/api/tasks/${taskId}`, { projectId: projects.tech }).expect(200);
    const moved = await details("anna");
    expect(moved.projectId).toBe(projects.tech);
    expect(moved.alsoIn?.map((entry) => entry.id)).toEqual([projects.sales]);
    expect(await t.prisma.taskPlacement.count({ where: { projectId: projects.tech } })).toBe(0);
  });

  it("can be assigned to people of any of its projects", async () => {
    // Tom reads "Vertrieb" only.
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { assigneeIds: [ids.tom] })
      .expect(400);
    await place("anna", projects.sales).expect(201);
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { assigneeIds: [ids.tom] })
      .expect(200);
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { assigneeIds: [ids.sara] })
      .expect(400);
  });

  it("is out of sight while the further project is archived, and back with it", async () => {
    await place("anna", projects.sales).expect(201);
    await as("max").post(`/api/projects/${projects.sales}/archive`).expect(200);
    await as("tom").get(`/api/tasks/${taskId}`).expect(404);
    expect((await details("anna")).alsoIn).toBeUndefined();
    await as("max").post(`/api/projects/${projects.sales}/restore`).expect(200);
    expect((await details("tom")).projectName).toBe("Vertrieb");
  });

  it("moves along when its column is deleted, and goes with its project", async () => {
    const columns = (await as("max").get(`/api/projects/${projects.sales}/board`).expect(200)).body
      .columns as { id: string; done: boolean }[];
    const [first, second] = columns;
    if (!first || !second) throw new Error("The project has one column only");
    await place("anna", projects.sales, { columnId: first.id }).expect(201);
    await as("max").del(`/api/columns/${first.id}`).expect(409);
    await as("max").del(`/api/columns/${first.id}?moveTo=${second.id}`).expect(200);
    expect(await t.prisma.taskPlacement.findFirstOrThrow({ where: { taskId } })).toMatchObject({
      columnId: second.id,
    });
    await t.prisma.project.delete({ where: { id: projects.sales } });
    expect(await t.prisma.taskPlacement.count()).toBe(0);
    expect(await t.prisma.task.count({ where: { id: taskId } })).toBe(1);
  });
});

describe("where a task of further projects shows (A17)", () => {
  /** The tasks of a list as "title @ project". */
  const named = (tasks: readonly { title: string; projectName: string }[]) =>
    tasks.map((task) => `${task.title} @ ${task.projectName}`);

  it("stands on the board of the further project, in its column there", async () => {
    const columns = (await as("max").get(`/api/projects/${projects.sales}/board`).expect(200)).body
      .columns as { id: string }[];
    const second = columns[1];
    if (!second) throw new Error("The project has one column only");
    await place("anna", projects.sales, { columnId: second.id }).expect(201);
    const board = (await as("tom").get(`/api/projects/${projects.sales}/board`).expect(200))
      .body as { tasks: { id: string; columnId: string; projectId: string; alsoIn?: unknown }[] };
    expect(board.tasks).toEqual([
      expect.objectContaining({ id: taskId, columnId: second.id, projectId: projects.sales }),
    ]);
    expect(board.tasks[0]?.alsoIn).toBeUndefined();
    expect(JSON.stringify(board)).not.toContain(projects.home);
    // Anna sees both projects: the task keeps its own, "Vertrieb" is a further one.
    const anna = (await as("anna").get(`/api/projects/${projects.sales}/board`).expect(200))
      .body as { tasks: { projectId: string; alsoIn?: { name: string }[] }[] };
    expect(anna.tasks[0]).toMatchObject({
      projectId: projects.home,
      alsoIn: [{ name: "Vertrieb" }],
    });
    // The home board is unchanged, and Lena does not learn of "Vertrieb".
    const home = (await as("lena").get(`/api/projects/${projects.home}/board`).expect(200))
      .body as { tasks: { alsoIn?: unknown }[] };
    expect(home.tasks).toHaveLength(1);
    expect(home.tasks[0]?.alsoIn).toBeUndefined();
    await as("sara").get(`/api/projects/${projects.sales}/board`).expect(404);
  });

  it("shows up in the views, the search, my day and saved filters of its readers", async () => {
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { due: { date: "2030-01-10", time: null }, starred: true })
      .expect(200);
    await place("anna", projects.sales).expect(201);

    const planned = (await as("tom").get("/api/views/planned").expect(200)).body as {
      title: string;
      projectName: string;
      role: string;
    }[];
    expect(named(planned)).toEqual(["Router tauschen @ Vertrieb"]);
    expect(planned[0]?.role).toBe("READ");
    expect(named((await as("anna").get("/api/views/planned").expect(200)).body)).toEqual([
      "Router tauschen @ Onboarding",
    ]);
    expect((await as("sara").get("/api/views/planned").expect(200)).body).toEqual([]);

    const search = await as("tom").get("/api/search?q=Router").expect(200);
    expect(search.body.tasks).toHaveLength(1);
    expect(JSON.stringify(search.body)).not.toContain("Onboarding");
    expect((await as("sara").get("/api/search?q=Router").expect(200)).body.tasks).toEqual([]);

    await as("tom").post("/api/my-day", { taskId }).expect(200);
    await as("sara").post("/api/my-day", { taskId }).expect(404);
    const day = (await as("tom").get("/api/my-day").expect(200)).body as {
      tasks: { title: string; projectName: string }[];
    };
    expect(named(day.tasks)).toEqual(["Router tauschen @ Vertrieb"]);

    const saved = (
      await as("tom")
        .post("/api/saved-filters", { name: "Vertrieb", projectId: projects.sales, filter: {} })
        .expect(201)
    ).body as { id: string; name: string }[];
    const filterId = saved.find((entry) => entry.name === "Vertrieb")?.id ?? "";
    const found = (await as("tom").get(`/api/saved-filters/${filterId}/tasks`).expect(200))
      .body as { title: string; projectName: string }[];
    expect(named(found)).toEqual(["Router tauschen @ Vertrieb"]);
  });
});

describe("who hears of a task of further projects (A17)", () => {
  it("names, assigns and tells the people of every project of the task", async () => {
    await place("anna", projects.sales).expect(201);
    // People of "Vertrieb" belong to the task now; Sara does not.
    const people = (await as("anna").get(`/api/tasks/${taskId}/people`).expect(200)).body as {
      name: string;
    }[];
    expect(people.map((person) => person.name)).toEqual([
      "Anna Kern",
      "Lena Berg",
      "Max Steiner",
      "Tom Huber",
    ]);
    await as("tom").get(`/api/tasks/${taskId}/people`).expect(200);
    await as("sara").get(`/api/tasks/${taskId}/people`).expect(404);

    await as("anna")
      .patch(`/api/tasks/${taskId}`, { assigneeIds: [ids.tom] })
      .expect(200);
    await as("anna")
      .post(`/api/tasks/${taskId}/comments`, {
        body: "Bitte prüfen, @Tom Huber",
        mentionIds: [ids.tom],
      })
      .expect(201);
    await as("anna")
      .post(`/api/tasks/${taskId}/comments`, {
        body: "@Sara Vogel auch",
        mentionIds: [ids.sara],
      })
      .expect(400);
    const bell = (await as("tom").get("/api/notifications").expect(200)).body as {
      type: string;
    }[];
    expect(bell.map((entry) => entry.type).sort()).toEqual(["ASSIGNED", "MENTIONED"]);
  });

  it("lets readers of a further project read the history, not a stranger", async () => {
    await place("anna", projects.sales).expect(201);
    await as("tom").get(`/api/tasks/${taskId}/history`).expect(200);
    await as("sara").get(`/api/tasks/${taskId}/history`).expect(404);
    // Out of the project, out of sight: the bell hides what it told before.
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { assigneeIds: [ids.tom] })
      .expect(200);
    expect((await as("tom").get("/api/notifications").expect(200)).body).toHaveLength(1);
    await unplace("anna", projects.sales).expect(204);
    await as("tom").get(`/api/tasks/${taskId}/history`).expect(404);
    expect((await as("tom").get("/api/notifications").expect(200)).body).toEqual([]);
  });
});

describe("a task of further projects in the exports (A17)", () => {
  interface Exported {
    projects: {
      id: string;
      name: string;
      tasks: {
        id: string;
        column: string;
        alsoIn?: string[];
        homeProjectId?: string | null;
        fields?: object;
      }[];
    }[];
  }
  const exported = async (who: Who, path = "/api/export?format=json") =>
    (await as(who).get(path).expect(200)).body as Exported;

  it("stands once: under its own project, or under the first further one", async () => {
    await place("anna", projects.sales).expect(201);
    await place("anna", projects.tech).expect(201);
    // Anna sees all three: the task stands under "Onboarding" and names the others.
    const all = await exported("anna");
    const mentions = all.projects.flatMap((project) =>
      project.tasks.filter((task) => task.id === taskId).map(() => project.name),
    );
    expect(mentions).toEqual(["Onboarding"]);
    const home = all.projects.find((project) => project.id === projects.home);
    expect(home?.tasks[0]?.alsoIn?.toSorted()).toEqual([projects.sales, projects.tech].toSorted());

    // Tom sees "Vertrieb" and his "Technik": once, without the fields of its own project, and
    // without naming that project.
    const tom = await exported("tom");
    const entries = tom.projects.flatMap((project) =>
      project.tasks.filter((task) => task.id === taskId).map((task) => ({ project, task })),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.task).toMatchObject({ homeProjectId: null });
    expect(entries[0]?.task.fields).toBeUndefined();
    expect(JSON.stringify(tom)).not.toContain(projects.home);
    expect(JSON.stringify(tom)).not.toContain("Onboarding");

    // The export of "Vertrieb" alone names the task's own project to Anna, who sees it.
    const sales = await exported("anna", `/api/projects/${projects.sales}/export?format=json`);
    expect(sales.projects[0]?.tasks).toEqual([
      expect.objectContaining({ id: taskId, homeProjectId: projects.home }),
    ]);
  });

  it("lists the placements a user made in the information about their data", async () => {
    await place("anna", projects.sales).expect(201);
    await place("max", projects.tech).expect(201);
    const data = (await as("max").get("/api/me/data-export").expect(200)).body as {
      placements: {
        id: string;
        task?: { project: { name: string } };
        project?: { name: string };
      }[];
    };
    expect(data.placements).toEqual([
      expect.objectContaining({
        id: `${taskId}:${projects.tech}`,
        project: { id: projects.tech, name: "Technik" },
      }),
    ]);
    // Max sees the task through his "Vertrieb", first of its further projects: it is named by
    // that one.
    expect(data.placements[0]?.task?.project.name).toBe("Vertrieb");
    expect(JSON.stringify(data)).not.toContain("Onboarding");
  });
});

describe("a task on the boards of further projects (A17)", () => {
  interface Board {
    columns: { id: string; name: string; done: boolean }[];
    tasks: { id: string; title: string; columnId: string; done: boolean }[];
  }
  const board = async (who: Who, projectId: string) =>
    (await as(who).get(`/api/projects/${projectId}/board`).expect(200)).body as Board;
  const column = (state: Board, name: string) => {
    const found = state.columns.find((entry) => entry.name === name);
    if (!found) throw new Error(`No column ${name}`);
    return found.id;
  };
  /** The titles in a column, top to bottom. */
  const cards = (state: Board, name: string) =>
    state.tasks.filter((task) => task.columnId === column(state, name)).map((task) => task.title);

  it("moves on the board of a further project, not on its own one", async () => {
    await place("anna", projects.sales).expect(201);
    const sales = await board("max", projects.sales);
    await as("max")
      .post(`/api/projects/${projects.sales}/tasks`, {
        title: "Angebot",
        columnId: column(sales, "In Arbeit"),
      })
      .expect(201);
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "In Arbeit"), position: 1 })
      .expect(200);
    expect(cards(await board("max", projects.sales), "In Arbeit")).toEqual([
      "Angebot",
      "Router tauschen",
    ]);
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "In Arbeit"), position: 0 })
      .expect(200);
    expect(cards(await board("max", projects.sales), "In Arbeit")).toEqual([
      "Router tauschen",
      "Angebot",
    ]);
    // Its own board did not move.
    const home = await board("anna", projects.home);
    expect(cards(home, "Offen")).toEqual(["Router tauschen"]);
    // A new card goes behind the placed ones.
    await as("max")
      .post(`/api/projects/${projects.sales}/tasks`, {
        title: "Neu",
        columnId: column(sales, "In Arbeit"),
      })
      .expect(201);
    expect(cards(await board("max", projects.sales), "In Arbeit")).toEqual([
      "Router tauschen",
      "Angebot",
      "Neu",
    ]);
  });

  it("is checked off in the done column of a further project, and every card follows", async () => {
    await place("anna", projects.sales).expect(201);
    await place("anna", projects.tech).expect(201);
    const sales = await board("max", projects.sales);
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "Erledigt"), position: 0 })
      .expect(200);
    expect((await details("anna")).done).toBe(true);
    expect(cards(await board("anna", projects.home), "Erledigt")).toEqual(["Router tauschen"]);
    expect(cards(await board("anna", projects.tech), "Erledigt")).toEqual(["Router tauschen"]);

    // Out of the done column again: open, on every board.
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "Offen"), position: 0 })
      .expect(200);
    expect((await details("anna")).done).toBe(false);
    expect(cards(await board("anna", projects.home), "Erledigt")).toEqual([]);
    expect(cards(await board("anna", projects.tech), "Erledigt")).toEqual([]);
    expect(cards(await board("anna", projects.tech), "Offen")).toEqual(["Router tauschen"]);
    // Contradictions are refused.
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "Erledigt"), done: false })
      .expect(400);
  });

  it("checked off and taken back: the cards on the further boards come back too", async () => {
    await place("anna", projects.tech).expect(201);
    const before = await details("anna");
    await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200);
    expect(cards(await board("anna", projects.tech), "Erledigt")).toEqual(["Router tauschen"]);
    await as("anna")
      .post(`/api/tasks/${taskId}/undo-done`, {
        columnId: before.columnId,
        position: before.position,
      })
      .expect(200);
    expect(cards(await board("anna", projects.tech), "Erledigt")).toEqual([]);
    expect(cards(await board("anna", projects.tech), "Offen")).toEqual(["Router tauschen"]);
  });

  it("puts an open task into no done column", async () => {
    const tech = await board("anna", projects.tech);
    await place("anna", projects.tech, { columnId: column(tech, "Erledigt") }).expect(400);
  });

  it("brings the next task of a series into the same further projects", async () => {
    await as("anna")
      .patch(`/api/tasks/${taskId}`, {
        due: { date: "2030-01-07", time: null },
        recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] },
      })
      .expect(200);
    await place("anna", projects.sales).expect(201);
    const done = (await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200))
      .body as TaskDetails;
    const nextId = done.nextTask?.id ?? "";
    expect(nextId).not.toBe("");
    const next = await details("anna", nextId);
    expect(next.alsoIn?.map((entry) => entry.name)).toEqual(["Vertrieb"]);
    const sales = await board("tom", projects.sales);
    expect(sales.tasks.find((task) => task.id === nextId)?.columnId).toBe(column(sales, "Offen"));
  });
});

describe("own fields of a task in further projects (A15, A17)", () => {
  /** Makes a field and returns it. */
  async function field(projectId: string, body: object) {
    const all = (await as("anna").post(`/api/projects/${projectId}/fields`, body).expect(201))
      .body as { id: string; name: string; options: { id: string; name: string }[] }[];
    const made = all.at(-1);
    if (!made) throw new Error("The field is missing");
    return made;
  }

  it("holds values of every project, and each reader sees those of the projects they see", async () => {
    const phase = await field(projects.home, {
      name: "Phase",
      kind: "CHOICE",
      options: ["Geheim-Plan", "Bau"],
    });
    const stage = await field(projects.sales, { name: "Stufe", kind: "TEXT" });
    const plan = phase.options[0]?.id ?? "";
    // A field of a project the task is not in is refused.
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { fields: { [stage.id]: "Angebot" } })
      .expect(400);
    await place("anna", projects.sales).expect(201);
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { fields: { [phase.id]: plan, [stage.id]: "Angebot" } })
      .expect(200);
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { due: { date: "2030-01-10", time: null } })
      .expect(200);

    expect((await details("anna")).fields).toEqual({ [phase.id]: plan, [stage.id]: "Angebot" });
    expect((await details("lena")).fields).toEqual({ [phase.id]: plan });
    expect((await details("tom")).fields).toEqual({ [stage.id]: "Angebot" });
    const board = (await as("tom").get(`/api/projects/${projects.sales}/board`).expect(200))
      .body as { tasks: { fields?: object }[] };
    expect(board.tasks[0]?.fields).toEqual({ [stage.id]: "Angebot" });
    const planned = (await as("tom").get("/api/views/planned").expect(200)).body as {
      fields?: object;
    }[];
    expect(planned[0]?.fields).toEqual({ [stage.id]: "Angebot" });
    const search = await as("tom").get("/api/search?q=Router").expect(200);
    expect(JSON.stringify(search.body)).not.toContain(phase.id);
    const history = await as("tom").get(`/api/tasks/${taskId}/history`).expect(200);
    expect(JSON.stringify(history.body)).not.toContain("Phase");
    expect(JSON.stringify(history.body)).not.toContain("Geheim-Plan");
    expect(JSON.stringify(history.body)).toContain("Stufe");
    const exported = await as("tom").get("/api/export?format=json").expect(200);
    expect(JSON.stringify(exported.body)).not.toContain("Geheim-Plan");

    // Out of "Vertrieb": its values go with it.
    await unplace("anna", projects.sales).expect(204);
    expect((await details("anna")).fields).toEqual({ [phase.id]: plan });
  });
});

describe("what stays with the task's own project (A17)", () => {
  interface Board {
    columns: { id: string; name: string; done: boolean }[];
    tasks: { id: string; title: string; columnId: string }[];
  }
  const board = async (who: Who, projectId: string) =>
    (await as(who).get(`/api/projects/${projectId}/board`).expect(200)).body as Board;
  const column = (state: Board, name: string) => {
    const found = state.columns.find((entry) => entry.name === name);
    if (!found) throw new Error(`No column ${name}`);
    return found.id;
  };

  it("keeps merging a task away and taking it out of the archive to its own project", async () => {
    await place("anna", projects.sales).expect(201);
    const target = (
      await as("max")
        .post(`/api/projects/${projects.sales}/tasks`, { title: "Angebot" })
        .expect(201)
    ).body.id as string;
    const merged = await as("max")
      .post(`/api/ai/tasks/${target}/merge/${taskId}/apply`, {
        title: "Zusammen",
        description: "",
        subtasks: [],
      })
      .expect(403);
    expect(merged.body.code).toBe("NEEDS_HOME_PROJECT");

    await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200);
    await as("anna").patch(`/api/tasks/${taskId}`, { archived: true }).expect(200);
    const reopened = await as("max").patch(`/api/tasks/${taskId}`, { done: false }).expect(403);
    expect(reopened.body.code).toBe("NEEDS_HOME_PROJECT");
    await as("max")
      .post("/api/tasks/bulk", { taskIds: [taskId], change: { kind: "done", done: false } })
      .expect(403);
    const sales = await board("max", projects.sales);
    await as("max")
      .post(`/api/tasks/${taskId}/undo-done`, { columnId: column(sales, "Offen"), position: 0 })
      .expect(403);
    expect(await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } })).toMatchObject({
      done: true,
      archivedAt: expect.any(Date) as Date,
    });
    // Anna, who edits its own project, may.
    await as("anna").patch(`/api/tasks/${taskId}`, { done: false }).expect(200);
  });

  it("answers a change of many tasks with the place its reader sees, and takes it back", async () => {
    await place("anna", projects.sales).expect(201);
    const sales = await board("max", projects.sales);
    const changed = (
      await as("max")
        .post("/api/tasks/bulk", { taskIds: [taskId], change: { kind: "done", done: true } })
        .expect(200)
    ).body as BulkResult;
    expect(changed.before).toEqual([
      expect.objectContaining({
        projectId: projects.sales,
        columnId: column(sales, "Offen"),
        done: false,
      }),
    ]);
    expect(JSON.stringify(changed)).not.toContain(projects.home);
    const back = (await as("max").post("/api/tasks/bulk", { restore: changed.before }).expect(200))
      .body as BulkResult;
    expect(JSON.stringify(back)).not.toContain(projects.home);
    expect(await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } })).toMatchObject({
      projectId: projects.home,
      done: false,
    });
    const after = await board("max", projects.sales);
    expect(after.tasks).toEqual([
      expect.objectContaining({ id: taskId, columnId: column(sales, "Offen") }),
    ]);
    // Anna sees its own project: her answer names it.
    const anna = (
      await as("anna")
        .post("/api/tasks/bulk", {
          taskIds: [taskId],
          change: { kind: "priority", priority: "HIGH" },
        })
        .expect(200)
    ).body as BulkResult;
    expect(anna.before[0]?.projectId).toBe(projects.home);
  });

  it("takes a check-off back to the place on the board of the further project", async () => {
    await place("anna", projects.sales).expect(201);
    const sales = await board("max", projects.sales);
    const working = column(sales, "In Arbeit");
    await as("max")
      .post(`/api/projects/${projects.sales}/tasks`, { title: "Angebot", columnId: working })
      .expect(201);
    await as("max").patch(`/api/tasks/${taskId}`, { columnId: working, position: 1 }).expect(200);
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "Erledigt"), position: 0 })
      .expect(200);
    await as("max")
      .post(`/api/tasks/${taskId}/undo-done`, { columnId: working, position: 1 })
      .expect(200);
    const after = await board("max", projects.sales);
    expect(
      after.tasks.filter((task) => task.columnId === working).map((task) => task.title),
    ).toEqual(["Angebot", "Router tauschen"]);
    // Its own board: open again, out of the done column.
    const home = await board("anna", projects.home);
    expect(home.tasks).toEqual([
      expect.objectContaining({ id: taskId, columnId: column(home, "Offen") }),
    ]);
  });

  it("takes a check-off back between the same cards, though one left the column before", async () => {
    const sales = await board("max", projects.sales);
    const open = column(sales, "Offen");
    const card = async (title: string) =>
      (
        await as("max")
          .post(`/api/projects/${projects.sales}/tasks`, { title, columnId: open })
          .expect(201)
      ).body.id as string;
    await card("A");
    const b = await card("B");
    await place("anna", projects.sales, { columnId: open }).expect(201);
    await card("C");
    // B leaves the column: a gap in the places of "Offen".
    await as("max").patch(`/api/tasks/${b}`, { done: true }).expect(200);
    const before = await board("max", projects.sales);
    const spot = before.tasks.find((task) => task.id === taskId) as unknown as {
      position: number;
    };
    await as("max")
      .patch(`/api/tasks/${taskId}`, { columnId: column(sales, "Erledigt"), position: 0 })
      .expect(200);
    await as("max")
      .post(`/api/tasks/${taskId}/undo-done`, { columnId: open, position: spot.position })
      .expect(200);
    const after = await board("max", projects.sales);
    expect(after.tasks.filter((task) => task.columnId === open).map((task) => task.title)).toEqual([
      "A",
      "Router tauschen",
      "C",
    ]);
  });

  it("names the next task of a series only to somebody who sees it", async () => {
    await as("anna")
      .patch(`/api/tasks/${taskId}`, {
        due: { date: "2030-01-07", time: null },
        recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [1] },
      })
      .expect(200);
    // Checked off while only in its own project: the next one stands there alone.
    const done = (await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200))
      .body as TaskDetails;
    expect(done.nextTask).not.toBeNull();
    await place("anna", projects.sales).expect(201);
    expect((await details("tom")).nextTask).toBeNull();
    expect((await details("lena")).nextTask?.id).toBe(done.nextTask?.id);
  });

  it("keeps the changes of fields of its own project out of the data of a former reader", async () => {
    await as("anna")
      .put(`/api/projects/${projects.home}/shares`, {
        users: [
          { userId: ids.lena, role: "READ" },
          { userId: ids.max, role: "EDIT" },
        ],
      })
      .expect(200);
    const [budget] = (
      await as("anna")
        .post(`/api/projects/${projects.home}/fields`, { name: "Budget-Geheim", kind: "TEXT" })
        .expect(201)
    ).body as { id: string }[];
    await place("anna", projects.sales).expect(201);
    await as("max")
      .patch(`/api/tasks/${taskId}`, { fields: { [budget?.id ?? ""]: "Streng-vertraulich" } })
      .expect(200);
    await as("anna")
      .put(`/api/projects/${projects.home}/shares`, {
        users: [{ userId: ids.lena, role: "READ" }],
      })
      .expect(200);
    // The entry stays, withheld like any other he may no longer read.
    const data = JSON.stringify((await as("max").get("/api/me/data-export").expect(200)).body);
    expect(data).not.toContain("Budget-Geheim");
    expect(data).not.toContain("Streng-vertraulich");
  });

  it("shows a card on the board of an archived further project in its column there", async () => {
    // Tom sees the task through his "Technik"; "Vertrieb", which he reads, is archived.
    await place("anna", projects.tech).expect(201);
    await place("anna", projects.sales).expect(201);
    const sales = await board("tom", projects.sales);
    await as("max").post(`/api/projects/${projects.sales}/archive`).expect(200);
    const archived = (await as("tom").get(`/api/projects/${projects.sales}/board`).expect(200))
      .body as { tasks: { id: string; projectId: string; columnId: string }[] };
    expect(archived.tasks).toEqual([
      expect.objectContaining({
        id: taskId,
        projectId: projects.sales,
        columnId: column(sales, "Offen"),
      }),
    ]);
  });

  it("keeps people of further projects as responsible when a task is merged into it", async () => {
    await place("anna", projects.sales).expect(201);
    const source = (
      await as("max")
        .post(`/api/projects/${projects.sales}/tasks`, { title: "Angebot" })
        .expect(201)
    ).body.id as string;
    await as("max")
      .patch(`/api/tasks/${source}`, { assigneeIds: [ids.tom] })
      .expect(200);
    await as("max")
      .post(`/api/ai/tasks/${taskId}/merge/${source}/apply`, {
        title: "Router tauschen",
        description: "",
        subtasks: [],
      })
      .expect(200);
    expect((await details("anna")).assignees.map((person) => person.name)).toEqual(["Tom Huber"]);
  });

  it("tells somebody without its own project nothing by refusing: moving, columns, fields", async () => {
    await place("anna", projects.sales).expect(201);
    const home = await board("anna", projects.home);
    const [budget] = (
      await as("anna")
        .post(`/api/projects/${projects.home}/fields`, { name: "Budget", kind: "TEXT" })
        .expect(201)
    ).body as { id: string }[];
    const refused = async (body: object, status: number, code: string) => {
      const answer = await as("max").patch(`/api/tasks/${taskId}`, body).expect(status);
      expect(answer.body.code).toBe(code);
    };
    // Its own project and any other project: the same answer.
    await refused({ projectId: projects.home }, 403, "NEEDS_HOME_PROJECT");
    await refused({ projectId: projects.tech }, 403, "NEEDS_HOME_PROJECT");
    for (const projectId of [projects.home, projects.tech]) {
      await as("max")
        .post("/api/tasks/bulk", { taskIds: [taskId], change: { kind: "move", projectId } })
        .expect(403);
    }
    const [state] = (
      (
        await as("max")
          .post("/api/tasks/bulk", {
            taskIds: [taskId],
            change: { kind: "priority", priority: "HIGH" },
          })
          .expect(200)
      ).body as BulkResult
    ).before;
    for (const projectId of [projects.home, projects.tech]) {
      await as("max")
        .post("/api/tasks/bulk", { restore: [{ ...state, projectId }] })
        .expect(403);
    }
    // A column of its own board, a column of a board he cannot see, a place alone.
    await refused({ columnId: column(home, "In Arbeit"), position: 0 }, 400, "INVALID_INPUT");
    await refused({ columnId: column(home, "Offen"), position: 0 }, 400, "INVALID_INPUT");
    const tech = await board("tom", projects.tech);
    await refused({ columnId: column(tech, "In Arbeit"), position: 0 }, 400, "INVALID_INPUT");
    await refused({ position: 0 }, 400, "INVALID_INPUT");
    // A field of its own project is unknown to him, like any other.
    await refused({ fields: { [budget?.id ?? ""]: "1000" } }, 400, "UNKNOWN_FIELD");
    const after = await board("anna", projects.home);
    expect(after.tasks.find((task) => task.id === taskId)?.columnId).toBe(column(home, "Offen"));
  });

  it("takes a change of many tasks back, though the project its answer named is archived now", async () => {
    await place("anna", projects.sales).expect(201);
    await place("anna", projects.tech).expect(201);
    const changed = (
      await as("max")
        .post("/api/tasks/bulk", {
          taskIds: [taskId],
          change: { kind: "priority", priority: "HIGH" },
        })
        .expect(200)
    ).body as BulkResult;
    expect(changed.before[0]?.projectId).toBe(projects.sales);
    await as("max").post(`/api/projects/${projects.sales}/archive`).expect(200);
    await as("max").post("/api/tasks/bulk", { restore: changed.before }).expect(200);
    expect(await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } })).toMatchObject({
      projectId: projects.home,
      priority: "NONE",
    });
  });

  it("lets a field changed back and forth leave no entry in the history", async () => {
    const [budget] = (
      await as("anna")
        .post(`/api/projects/${projects.home}/fields`, { name: "Budget", kind: "TEXT" })
        .expect(201)
    ).body as { id: string }[];
    const set = (value: string) =>
      as("anna")
        .patch(`/api/tasks/${taskId}`, { fields: { [budget?.id ?? ""]: value } })
        .expect(200);
    // A value from before, without an entry of its own.
    await t.prisma.taskFieldValue.create({
      data: { taskId, fieldId: budget?.id ?? "", text: "A" },
    });
    const entries = async () =>
      (
        (await as("anna").get(`/api/tasks/${taskId}/history`).expect(200)).body as {
          entries: { field: string | null }[];
        }
      ).entries.filter((entry) => entry.field === "field");
    // Changed and changed back by the same person at once: the entry goes again (A12).
    await set("B");
    expect(await entries()).toHaveLength(1);
    await set("A");
    expect(await entries()).toEqual([]);
  });

  it("takes relations while a further project is active, though its own one is archived", async () => {
    await place("anna", projects.sales).expect(201);
    const other = (
      await as("max")
        .post(`/api/projects/${projects.sales}/tasks`, { title: "Angebot" })
        .expect(201)
    ).body.id as string;
    await as("anna").post(`/api/projects/${projects.home}/archive`).expect(200);
    await as("max").post(`/api/tasks/${other}/relations`, { taskId, kind: "RELATES" }).expect(201);
  });

  it("keeps fields of further projects out of the archive and the history of its own one", async () => {
    await place("anna", projects.sales).expect(201);
    const [stage] = (
      await as("max")
        .post(`/api/projects/${projects.sales}/fields`, { name: "Stufe", kind: "TEXT" })
        .expect(201)
    ).body as { id: string }[];
    await as("max")
      .patch(`/api/tasks/${taskId}`, { fields: { [stage?.id ?? ""]: "Angebot" } })
      .expect(200);
    // The field goes; its entry in the history stays with "Vertrieb".
    await as("max")
      .del(`/api/fields/${stage?.id ?? ""}`)
      .expect(204);
    const history = await as("lena").get(`/api/tasks/${taskId}/history`).expect(200);
    expect(JSON.stringify(history.body)).not.toContain("Stufe");
    expect(
      JSON.stringify((await as("max").get(`/api/tasks/${taskId}/history`).expect(200)).body),
    ).toContain("Stufe");
    const [kept] = (
      await as("max")
        .post(`/api/projects/${projects.sales}/fields`, { name: "Phase", kind: "TEXT" })
        .expect(201)
    ).body as { id: string }[];
    await as("max")
      .patch(`/api/tasks/${taskId}`, { fields: { [kept?.id ?? ""]: "Bau" } })
      .expect(200);
    await as("anna").patch(`/api/tasks/${taskId}`, { done: true }).expect(200);
    await as("anna").patch(`/api/tasks/${taskId}`, { archived: true }).expect(200);
    const archive = await as("lena").get(`/api/projects/${projects.home}/archive`).expect(200);
    expect(JSON.stringify(archive.body)).toContain("Router tauschen");
    expect(JSON.stringify(archive.body)).not.toContain(kept?.id ?? "-");
  });

  it("shows no card to readers of an archived further project, on the board or in the export", async () => {
    await place("anna", projects.sales).expect(201);
    await as("max").post(`/api/projects/${projects.sales}/archive`).expect(200);
    const archived = await as("tom").get(`/api/projects/${projects.sales}/board`);
    expect(JSON.stringify(archived.body)).not.toContain("Router tauschen");
    const exported = await as("tom").get("/api/export?format=json").expect(200);
    expect(JSON.stringify(exported.body)).not.toContain("Router tauschen");
  });

  it("copies its own project without the values of fields of further projects", async () => {
    await place("anna", projects.sales).expect(201);
    const [stage] = (
      await as("max")
        .post(`/api/projects/${projects.sales}/fields`, { name: "Stufe", kind: "TEXT" })
        .expect(201)
    ).body as { id: string }[];
    await as("anna")
      .patch(`/api/tasks/${taskId}`, { fields: { [stage?.id ?? ""]: "Angebot" } })
      .expect(200);
    const copy = (
      await as("anna").post(`/api/projects/${projects.home}/copy`, { name: "Kopie" }).expect(201)
    ).body as { id: string };
    const copied = await t.prisma.task.findFirstOrThrow({
      where: { projectId: copy.id },
      include: { fieldValues: true },
    });
    expect(copied.fieldValues).toEqual([]);
  });

  it("keeps reminders of a task whose own project is archived, while a further one is active", async () => {
    await place("anna", projects.sales).expect(201);
    await as("anna").post(`/api/projects/${projects.home}/archive`).expect(200);
    await as("max")
      .post(`/api/tasks/${taskId}/reminders`, {
        kind: "ABSOLUTE",
        at: { date: "2030-01-15", time: "09:30" },
      })
      .expect(201);
    expect(await t.app.get(RemindersService).deliverDue(new Date("2030-01-15T08:31:00.000Z"))).toBe(
      1,
    );
    // With the further project archived too, the task is put aside with its reminders.
    await as("max").post(`/api/projects/${projects.sales}/archive`).expect(200);
    const refused = await as("anna")
      .post(`/api/tasks/${taskId}/reminders`, {
        kind: "ABSOLUTE",
        at: { date: "2030-01-16", time: "09:30" },
      })
      .expect(409);
    expect(refused.body.code).toBe("PROJECT_ARCHIVED");
  });
});

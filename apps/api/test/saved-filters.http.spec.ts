import {
  FAVORITES_PER_USER,
  type FavoritesInfo,
  NO_FILTER,
  type ProjectFieldInfo,
  SAVED_FILTERS_PER_USER,
  type SavedFilterInfo,
  type ViewTask,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SavedFiltersService } from "../src/saved-filters/saved-filters.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Saved filters (B7) and favorites (G6) are personal: each user keeps their own, and a filter
// only ever finds tasks of projects the user can see (spec 4.1).
// Cast: Anna owns a private project that Max reads and Tom edits; Tom owns a team project;
// Fremd owns a private project nobody else sees; Chef is the admin.
// "Now" is Thursday 26 November 2026, 11:00 in Vienna.

const NOW = new Date("2026-11-26T10:00:00.000Z");
const VIENNA = "Europe/Vienna";

let t: TestApp;
let service: SavedFiltersService;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;
const OWNER: Record<keyof typeof projects, Who> = {
  private: "anna",
  team: "tom",
  foreign: "fremd",
};

beforeAll(async () => {
  t = await createTestApp();
  service = t.app.get(SavedFiltersService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const create = async (who: Who, name: string, visibility: "PRIVATE" | "TEAM") =>
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies[who])
        .send({ name, visibility })
        .expect(201)
    ).body.id as string;
  projects.private = await create("anna", "Kunden-Onboarding", "PRIVATE");
  projects.team = await create("tom", "Intern", "TEAM");
  projects.foreign = await create("fremd", "Geheim", "PRIVATE");
  await share([
    { userId: ids.max, role: "READ" },
    { userId: ids.tom, role: "EDIT" },
  ]);
});

afterAll(async () => {
  await t.close();
});

const share = (users: object[]) =>
  put(t.app, `/api/projects/${projects.private}/shares`)
    .set("Cookie", cookies.anna)
    .send({ users })
    .expect(200);

async function task(project: keyof typeof projects, title: string, extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projects[project]}/tasks`)
    .set("Cookie", cookies[OWNER[project]])
    .send({ title, ...extra })
    .expect(201);
  return response.body.id as string;
}

const due = (date: string) => ({ due: { date, time: null } });

const filtersOf = async (who: Who) =>
  (await get(t.app, "/api/saved-filters").set("Cookie", cookies[who]).expect(200))
    .body as SavedFilterInfo[];
const names = (filters: readonly SavedFilterInfo[]) => filters.map((filter) => filter.name);
const createFilter = (who: Who, body: object) =>
  post(t.app, "/api/saved-filters").set("Cookie", cookies[who]).send(body);
const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/saved-filters/${id}`).set("Cookie", cookies[who]).send(changes);

/** Saves a filter and returns its id. */
async function saved(who: Who, name: string, body: object = {}): Promise<string> {
  const all = (await createFilter(who, { name, filter: {}, ...body }).expect(201))
    .body as SavedFilterInfo[];
  const created = all.find((entry) => entry.name === name);
  if (!created) throw new Error("The new filter is missing from the answer");
  return created.id;
}

/** Titles of the tasks a filter finds for a user, "now" as above. */
async function found(who: Who, filterId: string): Promise<string[]> {
  const tasks = await service.tasks({ id: ids[who], timezone: VIENNA }, filterId, NOW);
  return tasks.map((entry) => entry.title);
}

const favoritesOf = async (who: Who) =>
  (await get(t.app, "/api/favorites").set("Cookie", cookies[who]).expect(200))
    .body as FavoritesInfo;
const pin = (who: Who, projectId: string) =>
  put(t.app, `/api/projects/${projectId}/favorite`).set("Cookie", cookies[who]);
const unpin = (who: Who, projectId: string) =>
  del(t.app, `/api/projects/${projectId}/favorite`).set("Cookie", cookies[who]);

describe("saved filters (B7)", () => {
  it("are saved at the end, with what was left out switched off", async () => {
    await saved("anna", "Hoch", { filter: { priority: "HIGH" } });
    const all = (
      await createFilter("anna", {
        name: "Board von Tom",
        projectId: projects.private,
        filter: { person: ids.tom },
        grouping: "label",
        view: "table",
        pinned: true,
      }).expect(201)
    ).body as SavedFilterInfo[];
    expect(all).toEqual([
      {
        id: expect.any(String),
        name: "Hoch",
        projectId: null,
        projectName: null,
        filter: { ...NO_FILTER, priority: "HIGH" },
        grouping: "column",
        view: null,
        pinned: false,
      },
      {
        id: expect.any(String),
        name: "Board von Tom",
        projectId: projects.private,
        projectName: "Kunden-Onboarding",
        filter: { ...NO_FILTER, person: ids.tom },
        grouping: "label",
        view: "table",
        pinned: true,
      },
    ]);
    expect(await filtersOf("anna")).toEqual(all);
  });

  it("have no look without a project", async () => {
    const id = await saved("anna", "Überall", { view: "calendar" });
    expect(await filtersOf("anna")).toMatchObject([{ id, view: null }]);
    await change("anna", id, { view: "table" }).expect(200);
    expect(await filtersOf("anna")).toMatchObject([{ id, view: null }]);
  });

  it("are renamed, changed, pinned and moved", async () => {
    const first = await saved("anna", "Eins");
    await saved("anna", "Zwei");
    const third = await saved("anna", "Drei", { projectId: projects.private });
    await change("anna", first, {
      name: "Erster",
      filter: { due: "overdue", label: "none" },
      grouping: "due",
      pinned: true,
    }).expect(200);
    await change("anna", third, { view: "calendar", position: 0 }).expect(200);
    const all = await filtersOf("anna");
    expect(names(all)).toEqual(["Drei", "Erster", "Zwei"]);
    expect(all[0]).toMatchObject({ view: "calendar" });
    expect(all[1]).toMatchObject({
      filter: { ...NO_FILTER, due: "overdue", label: "none" },
      grouping: "due",
      pinned: true,
    });
    // A place past the end means the end.
    await change("anna", third, { position: SAVED_FILTERS_PER_USER }).expect(200);
    expect(names(await filtersOf("anna"))).toEqual(["Erster", "Zwei", "Drei"]);
  });

  it("are deleted", async () => {
    const id = await saved("anna", "Weg damit");
    await del(t.app, `/api/saved-filters/${id}`).set("Cookie", cookies.anna).expect(200);
    expect(await filtersOf("anna")).toEqual([]);
    await del(t.app, `/api/saved-filters/${id}`).set("Cookie", cookies.anna).expect(404);
  });

  it("never share a name within one user, whatever the letter case", async () => {
    const id = await saved("anna", "Dringend");
    expect(
      (await createFilter("anna", { name: "DRINGEND", filter: {} }).expect(409)).body.code,
    ).toBe("NAME_TAKEN");
    const other = await saved("anna", "Später");
    await change("anna", other, { name: "dringend" }).expect(409);
    await change("anna", id, { name: "Dringend" }).expect(200);
    // Somebody else may use the name.
    await saved("tom", "Dringend");
    await expect(
      t.prisma.savedFilter.create({
        data: { userId: ids.anna, name: "dRINGEND", filter: {}, position: 9 },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("keep names unique and the limit when requests come at the same moment", async () => {
    const same = await Promise.all(
      Array.from({ length: 5 }, () => createFilter("anna", { name: "Gleich", filter: {} })),
    );
    expect(same.map((answer) => answer.status).sort()).toEqual([201, 409, 409, 409, 409]);
    await t.prisma.savedFilter.createMany({
      data: Array.from({ length: SAVED_FILTERS_PER_USER - 3 }, (_, index) => ({
        userId: ids.anna,
        name: `Filter ${String(index)}`,
        filter: {},
        position: index + 1,
      })),
    });
    const many = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createFilter("anna", { name: `Neu ${String(index)}`, filter: {} }),
      ),
    );
    expect(many.map((answer) => answer.status).sort()).toEqual([201, 201, 400, 400, 400]);
    expect(await filtersOf("anna")).toHaveLength(SAVED_FILTERS_PER_USER);
    expect(
      (await createFilter("anna", { name: "Einer zu viel", filter: {} }).expect(400)).body.code,
    ).toBe("TOO_MANY_FILTERS");
  });

  it("keep a filter out of reach of everybody but its owner", async () => {
    const id = await saved("anna", "Meiner", { projectId: projects.private });
    for (const who of ["max", "tom", "fremd", "chef"] as const) {
      expect(await filtersOf(who)).toEqual([]);
      await change(who, id, { name: "Gestohlen" }).expect(404);
      await del(t.app, `/api/saved-filters/${id}`).set("Cookie", cookies[who]).expect(404);
      await get(t.app, `/api/saved-filters/${id}/tasks`).set("Cookie", cookies[who]).expect(404);
    }
    expect(names(await filtersOf("anna"))).toEqual(["Meiner"]);
  });

  it("refuse a project the user cannot see, like one that does not exist", async () => {
    for (const projectId of [projects.foreign, "019a0000-0000-7000-8000-000000000000"]) {
      const answer = await createFilter("anna", { name: "Fremd", projectId, filter: {} }).expect(
        404,
      );
      expect(answer.body.code).toBe("NOT_FOUND");
    }
    // Reading is enough: the filter changes nothing in the project.
    await saved("max", "Lesen", { projectId: projects.private });
  });

  it("need a session and sound input", async () => {
    const id = await saved("anna", "Meiner");
    await get(t.app, "/api/saved-filters").expect(401);
    await post(t.app, "/api/saved-filters").send({ name: "Ohne", filter: {} }).expect(401);
    await patch(t.app, `/api/saved-filters/${id}`).send({ name: "Ohne" }).expect(401);
    await del(t.app, `/api/saved-filters/${id}`).expect(401);
    await get(t.app, `/api/saved-filters/${id}/tasks`).expect(401);

    await createFilter("anna", { name: "   ", filter: {} }).expect(400);
    await createFilter("anna", { name: "x".repeat(61), filter: {} }).expect(400);
    await createFilter("anna", { name: "Ohne Filter" }).expect(400);
    await createFilter("anna", { name: "Fremdes Feld", filter: { owner: ids.tom } }).expect(400);
    await createFilter("anna", { name: "Keine Kennung", filter: { person: "tom" } }).expect(400);
    await createFilter("anna", { name: "Prio", filter: { priority: "URGENT" } }).expect(400);
    await createFilter("anna", { name: "Fällig", filter: { due: "month" } }).expect(400);
    await createFilter("anna", { name: "Gruppe", filter: {}, grouping: "color" }).expect(400);
    await createFilter("anna", { name: "Ansicht", filter: {}, view: "gantt" }).expect(400);
    await createFilter("anna", { name: "Mit Extra", filter: {}, userId: ids.tom }).expect(400);
    await change("anna", id, { position: -1 }).expect(400);
    await change("anna", id, { projectId: projects.private }).expect(400);
    await change("anna", "keine-id", { name: "A" }).expect(400);
    await get(t.app, "/api/saved-filters/keine-id/tasks").set("Cookie", cookies.anna).expect(400);
  });
});

describe("the tasks of a saved filter (B7)", () => {
  it("are the open tasks of all projects the user sees that pass every part", async () => {
    const label = (
      await post(t.app, "/api/labels")
        .set("Cookie", cookies.anna)
        .send({ name: "Netzwerk", color: "blau" })
        .expect(201)
    ).body.id as string;
    const customer = (
      await post(t.app, "/api/customers")
        .set("Cookie", cookies.chef)
        .send({ name: "Zeller GmbH", code: "zel" })
        .expect(201)
    ).body.id as string;
    const router = await task("private", "Router tauschen", {
      priority: "HIGH",
      assigneeIds: [ids.tom],
      ...due("2026-11-25"),
    });
    await patch(t.app, `/api/tasks/${router}`)
      .set("Cookie", cookies.anna)
      .send({ labelIds: [label], customerId: customer })
      .expect(200);
    await task("private", "Rechnung schreiben", { priority: "HIGH", ...due("2026-11-26") });
    await task("team", "Server prüfen", {
      priority: "HIGH",
      assigneeIds: [ids.tom],
      ...due("2026-12-01"),
    });
    const done = await task("team", "Erledigt", { priority: "HIGH", assigneeIds: [ids.tom] });
    await patch(t.app, `/api/tasks/${done}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    await task("team", "Ohne alles");
    await task("foreign", "Geheim und hoch", { priority: "HIGH" });

    const all = await saved("anna", "Alles");
    expect(await found("anna", all)).toEqual([
      "Router tauschen",
      "Rechnung schreiben",
      "Server prüfen",
      "Ohne alles",
    ]);
    const high = await saved("anna", "Hoch", { filter: { priority: "HIGH" } });
    expect(await found("anna", high)).toEqual([
      "Router tauschen",
      "Rechnung schreiben",
      "Server prüfen",
    ]);
    const toms = await saved("anna", "Tom", { filter: { person: ids.tom } });
    expect(await found("anna", toms)).toEqual(["Router tauschen", "Server prüfen"]);
    const nobody = await saved("anna", "Niemand", { filter: { person: "none" } });
    expect(await found("anna", nobody)).toEqual(["Rechnung schreiben", "Ohne alles"]);
    const labelled = await saved("anna", "Netz", { filter: { label: label } });
    expect(await found("anna", labelled)).toEqual(["Router tauschen"]);
    const unlabelled = await saved("anna", "Ohne Label", { filter: { label: "none" } });
    expect(await found("anna", unlabelled)).toEqual([
      "Rechnung schreiben",
      "Server prüfen",
      "Ohne alles",
    ]);
    const zeller = await saved("anna", "Zeller", { filter: { customer } });
    expect(await found("anna", zeller)).toEqual(["Router tauschen"]);
    const overdue = await saved("anna", "Überfällig", { filter: { due: "overdue" } });
    expect(await found("anna", overdue)).toEqual(["Router tauschen"]);
    const today = await saved("anna", "Heute", { filter: { due: "today" } });
    expect(await found("anna", today)).toEqual(["Rechnung schreiben"]);
    const week = await saved("anna", "Woche", { filter: { due: "week" } });
    expect(await found("anna", week)).toEqual(["Rechnung schreiben", "Server prüfen"]);
    const undated = await saved("anna", "Ohne Datum", { filter: { due: "none" } });
    expect(await found("anna", undated)).toEqual(["Ohne alles"]);
    const both = await saved("anna", "Tom und hoch diese Woche", {
      filter: { person: ids.tom, priority: "HIGH", due: "week" },
    });
    expect(await found("anna", both)).toEqual(["Server prüfen"]);

    // Over the network the answer carries the project of each task and the user's role.
    const answer = (
      await get(t.app, `/api/saved-filters/${toms}/tasks`).set("Cookie", cookies.anna).expect(200)
    ).body as ViewTask[];
    expect(answer.map((entry) => [entry.title, entry.projectName, entry.role])).toEqual([
      ["Router tauschen", "Kunden-Onboarding", "OWNER"],
      ["Server prüfen", "Intern", expect.any(String)],
    ]);
  });

  it("follow the customer of the project when the task has none of its own (C16)", async () => {
    const customer = (
      await post(t.app, "/api/customers")
        .set("Cookie", cookies.chef)
        .send({ name: "Zeller GmbH", code: "zel" })
        .expect(201)
    ).body.id as string;
    await t.prisma.project.update({ where: { id: projects.team }, data: { customerId: customer } });
    await task("team", "Vom Projekt");
    await task("private", "Ohne Kunde");
    const zeller = await saved("anna", "Zeller", { filter: { customer } });
    expect(await found("anna", zeller)).toEqual(["Vom Projekt"]);
    const none = await saved("anna", "Kein Kunde", { filter: { customer: "none" } });
    expect(await found("anna", none)).toEqual(["Ohne Kunde"]);
  });

  it("keep conditions on own fields in a filter of a project, and apply them (A15)", async () => {
    const addField = async (body: object) =>
      (
        await post(t.app, `/api/projects/${projects.private}/fields`)
          .set("Cookie", cookies.anna)
          .send(body)
          .expect(201)
      ).body as ProjectFieldInfo[];
    await addField({ name: "Phase", kind: "CHOICE", options: ["Planung", "Bau"] });
    const fields = await addField({ name: "Stunden", kind: "NUMBER" });
    const [phase, hours] = fields;
    const [plan, build] = phase?.options ?? [];
    if (!phase || !hours || !plan || !build) throw new Error("The fields are missing");
    const values = (taskId: string, fields: object) =>
      patch(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).send({ fields }).expect(200);
    await values(await task("private", "Planen"), { [phase.id]: plan.id, [hours.id]: 2 });
    await values(await task("private", "Bauen"), { [phase.id]: build.id });
    await task("private", "Offen");
    await task("team", "Anderswo");

    const id = await saved("anna", "Planung", {
      projectId: projects.private,
      filter: { fields: { [phase.id]: [plan.id, "none"] } },
    });
    const stored = (await filtersOf("anna")).find((entry) => entry.id === id);
    expect(stored?.filter).toEqual({ ...NO_FILTER, fields: { [phase.id]: [plan.id, "none"] } });
    expect(await found("anna", id)).toEqual(["Planen", "Offen"]);
    await change("anna", id, { filter: { fields: { [hours.id]: "set" } } }).expect(200);
    expect(await found("anna", id)).toEqual(["Planen"]);
    await change("anna", id, {
      filter: { priority: null, fields: { [hours.id]: "none", [phase.id]: [build.id] } },
    }).expect(200);
    expect(await found("anna", id)).toEqual(["Bauen"]);

    // A filter for all projects keeps no conditions on own fields.
    const everywhere = await saved("anna", "Überall", {
      filter: { fields: { [hours.id]: "set" } },
    });
    expect((await filtersOf("anna")).find((entry) => entry.id === everywhere)?.filter).toEqual(
      NO_FILTER,
    );

    // Grouping by a choice: in a filter of the project only.
    const grouped = await saved("anna", "Nach Phase", {
      projectId: projects.private,
      grouping: `field:${phase.id}`,
    });
    const groupedEverywhere = await saved("anna", "Alle nach Phase", {
      grouping: `field:${phase.id}`,
    });
    await change("anna", groupedEverywhere, { grouping: `field:${phase.id}` }).expect(200);
    const grouping = async (filterId: string) =>
      (await filtersOf("anna")).find((entry) => entry.id === filterId)?.grouping;
    expect(await grouping(grouped)).toBe(`field:${phase.id}`);
    expect(await grouping(groupedEverywhere)).toBe("column");
    await createFilter("anna", {
      name: "Kaputt",
      projectId: projects.private,
      grouping: "field:kaputt",
    }).expect(400);

    // The field is deleted: no task has a value of it any more, the condition stays.
    await del(t.app, `/api/fields/${hours.id}`).set("Cookie", cookies.anna).expect(204);
    expect(await found("anna", id)).toEqual(["Bauen"]);

    for (const fields of [
      { [phase.id]: [] },
      { [phase.id]: "irgendwas" },
      { [phase.id]: [plan.id, plan.id] },
      { "kein-feld": "set" },
    ]) {
      await createFilter("anna", {
        name: "Kaputt",
        projectId: projects.private,
        filter: { fields },
      }).expect(400);
    }
  });

  it("stay in the project of the filter", async () => {
    await task("private", "Im Projekt");
    await task("team", "Anderswo");
    const id = await saved("anna", "Nur Onboarding", { projectId: projects.private });
    expect(await found("anna", id)).toEqual(["Im Projekt"]);
  });

  it("are none while the user does not see the project, and come back with the access", async () => {
    await task("private", "Im Projekt");
    const id = await saved("max", "Onboarding", { projectId: projects.private });
    await share([{ userId: ids.tom, role: "EDIT" }]);
    expect(await found("max", id)).toEqual([]);
    expect(await filtersOf("max")).toMatchObject([
      { id, projectId: projects.private, projectName: null },
    ]);
    // A filter over all projects does not reach into the project either.
    const all = await saved("max", "Alles");
    expect(await found("max", all)).toEqual([]);
    await share([
      { userId: ids.tom, role: "EDIT" },
      { userId: ids.max, role: "READ" },
    ]);
    expect(await found("max", id)).toEqual(["Im Projekt"]);
    expect(await filtersOf("max")).toMatchObject([{ projectName: "Kunden-Onboarding" }, {}]);
  });

  it("leave out archived projects, like the fixed views", async () => {
    await task("private", "Im Archiv");
    const id = await saved("anna", "Onboarding", { projectId: projects.private });
    await post(t.app, `/api/projects/${projects.private}/archive`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(await found("anna", id)).toEqual([]);
  });

  it("go when their project is deleted for good", async () => {
    await saved("anna", "Onboarding", { projectId: projects.private });
    await saved("anna", "Alles");
    await t.prisma.project.delete({ where: { id: projects.private } });
    expect(names(await filtersOf("anna"))).toEqual(["Alles"]);
  });
});

describe("favorites (G6)", () => {
  it("are pinned in order and taken off again; doing it twice changes nothing", async () => {
    expect(await favoritesOf("anna")).toEqual({ projectIds: [] });
    await pin("anna", projects.team).expect(200);
    const answer = await pin("anna", projects.private).expect(200);
    expect(answer.body).toEqual({ projectIds: [projects.team, projects.private] });
    await pin("anna", projects.team).expect(200);
    expect(await favoritesOf("anna")).toEqual({ projectIds: [projects.team, projects.private] });
    await unpin("anna", projects.team).expect(200);
    await unpin("anna", projects.team).expect(200);
    expect(await favoritesOf("anna")).toEqual({ projectIds: [projects.private] });
  });

  it("are personal", async () => {
    await pin("anna", projects.private).expect(200);
    await pin("max", projects.team).expect(200);
    expect(await favoritesOf("anna")).toEqual({ projectIds: [projects.private] });
    expect(await favoritesOf("max")).toEqual({ projectIds: [projects.team] });
    expect(await favoritesOf("tom")).toEqual({ projectIds: [] });
  });

  it("refuse a project the user cannot see, like one that does not exist", async () => {
    for (const projectId of [projects.foreign, "019a0000-0000-7000-8000-000000000000"]) {
      expect((await pin("anna", projectId).expect(404)).body.code).toBe("NOT_FOUND");
      await unpin("anna", projectId).expect(404);
    }
    // The admin has no extra access.
    await pin("chef", projects.foreign).expect(404);
  });

  it("drop a project while the user has no access, and bring it back", async () => {
    await pin("max", projects.private).expect(200);
    await share([{ userId: ids.tom, role: "EDIT" }]);
    expect(await favoritesOf("max")).toEqual({ projectIds: [] });
    await share([
      { userId: ids.tom, role: "EDIT" },
      { userId: ids.max, role: "READ" },
    ]);
    expect(await favoritesOf("max")).toEqual({ projectIds: [projects.private] });
  });

  it("leave out archived projects and the inbox", async () => {
    await pin("anna", projects.private).expect(200);
    await post(t.app, `/api/projects/${projects.private}/archive`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(await favoritesOf("anna")).toEqual({ projectIds: [] });
    expect((await pin("anna", projects.private).expect(409)).body.code).toBe("PROJECT_ARCHIVED");
    // Taking it off still works.
    await unpin("anna", projects.private).expect(200);
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body;
    expect((await pin("anna", inbox.id).expect(400)).body.code).toBe("INBOX_FIXED");
  });

  it("are limited in number, also when requests come at the same moment", async () => {
    const extra = await Promise.all(
      Array.from(
        { length: FAVORITES_PER_USER + 1 },
        async (_, index) =>
          (
            await post(t.app, "/api/projects")
              .set("Cookie", cookies.tom)
              .send({ name: `Projekt ${String(index)}`, visibility: "PRIVATE" })
              .expect(201)
          ).body.id as string,
      ),
    );
    for (const projectId of extra.slice(0, FAVORITES_PER_USER - 2)) {
      await pin("tom", projectId).expect(200);
    }
    const rest = extra.slice(FAVORITES_PER_USER - 2);
    const answers = await Promise.all(rest.map((projectId) => pin("tom", projectId)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 200, 400]);
    expect(answers.find((answer) => answer.status === 400)?.body.code).toBe("TOO_MANY_FAVORITES");
    expect((await favoritesOf("tom")).projectIds).toHaveLength(FAVORITES_PER_USER);
  });

  it("need a session and a project id", async () => {
    await get(t.app, "/api/favorites").expect(401);
    await put(t.app, `/api/projects/${projects.private}/favorite`).expect(401);
    await del(t.app, `/api/projects/${projects.private}/favorite`).expect(401);
    await pin("anna", "keine-id").expect(400);
  });
});

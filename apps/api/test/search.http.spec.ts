import {
  SEARCH_LIMIT,
  SEARCH_MARK_END as E,
  SEARCH_MARK_START as S,
  type SearchResult,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Search (G1, spec 4.6): full text over title, description, checklist items, comments
// and project names, in PostgreSQL's German configuration; hits only from accessible projects.
// Cast: Anna owns a private project that Max reads and Tom edits; Tom owns a team project;
// Fremd owns a private project nobody else sees; Chef is the admin.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"private" | "team" | "foreign", string>;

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
  const create = async (who: Who, name: string, visibility: "PRIVATE" | "TEAM") =>
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies[who])
        .send({ name, visibility })
        .expect(201)
    ).body.id as string;
  projects.private = await create("anna", "Kunden-Onboarding", "PRIVATE");
  projects.team = await create("tom", "Intern", "TEAM");
  projects.foreign = await create("fremd", "Geheimprojekt", "PRIVATE");
  await put(t.app, `/api/projects/${projects.private}/shares`)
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

const OWNER: Record<keyof typeof projects, Who> = {
  private: "anna",
  team: "tom",
  foreign: "fremd",
};

async function task(project: keyof typeof projects, title: string, extra: object = {}) {
  const response = await post(t.app, `/api/projects/${projects[project]}/tasks`)
    .set("Cookie", cookies[OWNER[project]])
    .send({ title, ...extra })
    .expect(201);
  return response.body.id as string;
}
const subtask = (who: Who, taskId: string, title: string) =>
  post(t.app, `/api/tasks/${taskId}/subtasks`)
    .set("Cookie", cookies[who])
    .send({ title })
    .expect(201);
const comment = (who: Who, taskId: string, body: string) =>
  post(t.app, `/api/tasks/${taskId}/comments`)
    .set("Cookie", cookies[who])
    .send({ body })
    .expect(201);

async function search(who: Who, q: string): Promise<SearchResult> {
  const response = await get(t.app, "/api/search")
    .query({ q })
    .set("Cookie", cookies[who])
    .expect(200);
  return response.body as SearchResult;
}
const titles = async (who: Who, q: string) =>
  (await search(who, q)).tasks.map((hit) => hit.task.title);

describe("where the search looks (G1, SPEC 4.6)", () => {
  it("finds a task by its title, description, checklist items and comments", async () => {
    const byTitle = await task("private", "Router tauschen");
    const byDescription = await task("private", "Netzwerk prüfen", {
      description: "Im Lager steht noch der alte **Router** aus dem Jahr 2019.",
    });
    const bySubtask = await task("private", "Umzug vorbereiten");
    await subtask("anna", bySubtask, "Router einpacken");
    const byComment = await task("private", "Angebot einholen");
    await comment("tom", byComment, "Der Lieferant hat den Router erst nächste Woche.");
    await task("private", "Drucker entstauben");

    const result = await search("anna", "Router");
    expect(result.query).toBe("Router");
    const hits = new Map(result.tasks.map((hit) => [hit.task.id, hit]));
    expect([...hits.keys()].sort()).toEqual([byTitle, byDescription, bySubtask, byComment].sort());
    expect(hits.get(byTitle)).toMatchObject({ fields: ["title"], snippet: null });
    expect(hits.get(byDescription)).toMatchObject({
      fields: ["description"],
      snippet: { field: "description" },
    });
    // A short text is shown whole, formatting signs included; the word is marked.
    expect(hits.get(byDescription)?.snippet?.text).toBe(
      `Im Lager steht noch der alte **${S}Router${E}** aus dem Jahr 2019.`,
    );
    expect(hits.get(bySubtask)).toMatchObject({
      fields: ["subtask"],
      snippet: { field: "subtask", text: `${S}Router${E} einpacken` },
    });
    expect(hits.get(byComment)).toMatchObject({
      fields: ["comment"],
      snippet: { field: "comment" },
    });
    expect(hits.get(byComment)?.snippet?.text).toBe(
      `Der Lieferant hat den ${S}Router${E} erst nächste Woche.`,
    );
    // Each hit names its project and the user's role there.
    expect(hits.get(byTitle)?.task).toMatchObject({
      projectName: "Kunden-Onboarding",
      role: "OWNER",
    });
    // A hit in the title comes first.
    expect(result.tasks[0]?.task.id).toBe(byTitle);
  });

  it("cuts a long text down to a stretch around the hit", async () => {
    const before = Array.from({ length: 60 }, (_, index) => `Vorwort${index}`).join(" ");
    const after = Array.from({ length: 60 }, (_, index) => `Nachwort${index}`).join(" ");
    await task("private", "Langer Text", { description: `${before} Leuchtturm ${after}` });
    const [hit] = (await search("anna", "Leuchtturm")).tasks;
    const text = hit?.snippet?.text ?? "";
    expect(text).toContain(`${S}Leuchtturm${E}`);
    expect(text.split(" ").length).toBeLessThanOrEqual(22);
    expect(text.startsWith("… ")).toBe(true);
    expect(text.endsWith(" …")).toBe(true);
    expect(text).not.toContain("Vorwort0 ");
    expect(text).not.toContain("Nachwort59");
  });

  it("names every place of a task the words stand in", async () => {
    const id = await task("private", "Router tauschen", { description: "Neuer Router von Zyxel." });
    await subtask("anna", id, "Alten Router abbauen");
    await comment("anna", id, "Router ist da.");
    const [hit] = (await search("anna", "router")).tasks;
    expect(hit).toMatchObject({
      fields: ["title", "description", "subtask", "comment"],
      snippet: { field: "description" },
    });
  });

  it("finds projects and lists by their name", async () => {
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Onboarding-Checkliste", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    const result = await search("anna", "onboarding");
    expect(result.projects.map((project) => [project.name, project.kind])).toEqual([
      ["Kunden-Onboarding", "PROJECT"],
      ["Onboarding-Checkliste", "LIST"],
    ]);
    // Names are searched like titles: every part, in any order, by word form or beginning.
    const named = async (q: string) => (await search("anna", q)).projects.map((p) => p.name);
    expect(await named("kunden onboarding")).toEqual(["Kunden-Onboarding"]);
    expect(await named("Onboarding Kunden")).toEqual(["Kunden-Onboarding"]);
    expect(await named("Checklisten")).toEqual(["Onboarding-Checkliste"]);
    expect(await named("onboard check")).toEqual(["Onboarding-Checkliste"]);
    expect(await named("Kunden Checkliste")).toEqual([]);
    // The inbox is no project to be found, but its tasks are.
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body;
    await post(t.app, `/api/projects/${inbox.id}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Eingang aufräumen" })
      .expect(201);
    const inboxHits = await search("anna", "Eingang");
    expect(inboxHits.projects).toEqual([]);
    expect(inboxHits.tasks.map((hit) => [hit.task.title, hit.task.projectName])).toEqual([
      ["Eingang aufräumen", "Meine Aufgaben"],
    ]);
  });
});

describe("how the search matches (G1, SPEC 4.6)", () => {
  beforeEach(async () => {
    await task("private", "Rechnung an Meier schicken");
    await task("private", "Firewall-Regelwerk prüfen", {
      description: "Die Regeln für das Gästenetz sind veraltet.",
    });
    await task("private", "Übergabe der Schlüssel");
  });

  it("knows German word forms", async () => {
    expect(await titles("anna", "Rechnungen")).toEqual(["Rechnung an Meier schicken"]);
    expect(await titles("anna", "regel")).toEqual(["Firewall-Regelwerk prüfen"]);
    expect(await titles("anna", "geprüft")).toEqual([]);
    expect(await titles("anna", "prüfen")).toEqual(["Firewall-Regelwerk prüfen"]);
  });

  it("takes the beginning of a word, and in titles any part of it", async () => {
    expect(await titles("anna", "Rech")).toEqual(["Rechnung an Meier schicken"]);
    expect(await titles("anna", "gäste")).toEqual(["Firewall-Regelwerk prüfen"]);
    // "werk" stands in the middle of a word of the title.
    expect(await titles("anna", "werk")).toEqual(["Firewall-Regelwerk prüfen"]);
  });

  it("wants every word, in any order, whatever the case", async () => {
    expect(await titles("anna", "meier rechnung")).toEqual(["Rechnung an Meier schicken"]);
    expect(await titles("anna", "RECHNUNG MÜLLER")).toEqual([]);
    expect(await titles("anna", "übergabe")).toEqual(["Übergabe der Schlüssel"]);
  });

  it("takes the text as data: signs of the search syntax and of SQL find nothing extra", async () => {
    for (const q of [
      "%%",
      "__",
      "' OR 1=1 --",
      "a | b",
      "!x",
      "rech:* | schl:*",
      "\\",
      "()",
      "&&",
    ]) {
      const result = await search("anna", q);
      expect(
        result.tasks.map((hit) => hit.task.title),
        q,
      ).not.toContain("Übergabe der Schlüssel");
    }
    // A percent sign in a title is found as itself.
    await task("private", "Rabatt 20% prüfen");
    expect(await titles("anna", "20%")).toEqual(["Rabatt 20% prüfen"]);
    expect(await titles("anna", "0%")).toEqual(["Rabatt 20% prüfen"]);
    // Two percent signs are no wildcard either: no title has them.
    expect(await titles("anna", "%%")).toEqual([]);
  });

  it("finds the parts of the text anywhere in the task, not only side by side", async () => {
    const id = await task("private", "Router tauschen", {
      description: "Kunde Huber, Filiale Graz",
    });
    await subtask("anna", id, "Kabel beschriften");
    await comment("tom", id, "Termin am Dienstag.");
    await comment("anna", id, "Schlüssel beim Portier abholen.");
    const other = await task("private", "Drucker entstauben", { description: "Filiale Linz" });

    // Title and description, title and checklist, title and comment, two different comments.
    for (const q of ["Router Huber", "tauschen Kabel", "Router Dienstag", "Portier Termin"]) {
      expect(await titles("anna", q), q).toEqual(["Router tauschen"]);
    }
    expect((await search("anna", "Router Huber")).tasks[0]?.fields).toEqual([
      "title",
      "description",
    ]);
    // Every part must be in the same task: one here and one there is no hit.
    expect(await titles("anna", "Router Linz")).toEqual([]);
    expect(await titles("anna", "Router Huber Wien")).toEqual([]);
    expect(other).toBeTruthy();
  });

  it("leaves out filler words", async () => {
    // No "der" and no "und" stand anywhere in the task.
    expect(await titles("anna", "der Schlüssel und die Übergabe")).toEqual([
      "Übergabe der Schlüssel",
    ]);
    expect(await titles("anna", "die Rechnung")).toEqual(["Rechnung an Meier schicken"]);
  });

  it("finds dates, addresses, file names and numbers as they were written", async () => {
    const dated = await task("private", "Angebot einholen");
    await comment("anna", dated, "Liefertermin ist der 24.12.2026, bitte vormerken.");
    await task("private", "Neustart planen", {
      description: "Router 192.168.1.1 neu starten und angebot.pdf an meier@example.com schicken.",
    });
    await task("private", "Buchhaltung", { description: "Rechnung RE-2026 prüfen" });

    expect(await titles("anna", "24.12.2026")).toEqual(["Angebot einholen"]);
    expect(await titles("anna", "192.168.1.1")).toEqual(["Neustart planen"]);
    expect(await titles("anna", "angebot.pdf")).toEqual(["Neustart planen"]);
    expect(await titles("anna", "meier@example.com")).toEqual(["Neustart planen"]);
    expect(await titles("anna", "RE-2026")).toEqual(["Buchhaltung"]);
    // Also a part of such a text, as typed.
    expect(await titles("anna", "192.168")).toEqual(["Neustart planen"]);
    expect(await titles("anna", "Liefertermin 24.12")).toEqual(["Angebot einholen"]);

    // The snippet marks what was found, also when it was found as typed.
    const [byDate] = (await search("anna", "24.12.2026")).tasks;
    expect(byDate?.snippet).toEqual({
      field: "comment",
      text: `Liefertermin ist der ${S}24.12.2026${E}, bitte vormerken.`,
    });
    const [byPart] = (await search("anna", "192.168")).tasks;
    expect(byPart?.snippet?.text).toBe(
      `Router ${S}192.168${E}.1.1 neu starten und angebot.pdf an meier@example.com schicken.`,
    );
  });

  it("shows the stretch around a hit that was found as typed in a long text", async () => {
    const before = Array.from({ length: 40 }, (_, index) => `Vorwort${index}`).join(" ");
    const after = Array.from({ length: 40 }, (_, index) => `Nachwort${index}`).join(" ");
    await task("private", "Langer Text", {
      description: `${before} Zugangscode XK7-Delta9 ${after}`,
    });
    // "K7-Del" is no beginning of a word: only the text as typed finds it.
    const [hit] = (await search("anna", "K7-Del")).tasks;
    const text = hit?.snippet?.text ?? "";
    expect(text).toContain(`Zugangscode X${S}K7-Del${E}ta9 Nachwort0`);
    expect(text.startsWith("… ")).toBe(true);
    expect(text.endsWith(" …")).toBe(true);
    expect(text.length).toBeLessThan(160);
  });

  it("answers with nothing for a text that is too short", async () => {
    expect(await search("anna", " r ")).toEqual({
      query: "r",
      projects: [],
      tasks: [],
      notes: [],
      more: false,
    });
    expect((await search("anna", "")).tasks).toEqual([]);
  });

  it("returns a limited number of tasks and says when there are more", async () => {
    const column = await t.prisma.column.findFirstOrThrow({
      where: { projectId: projects.private },
    });
    await t.prisma.task.createMany({
      data: Array.from({ length: SEARCH_LIMIT + 5 }, (_, position) => ({
        projectId: projects.private,
        columnId: column.id,
        creatorId: ids.anna,
        title: `Serienbrief ${position}`,
        position: 100 + position,
      })),
    });
    const result = await search("anna", "Serienbrief");
    expect(result.tasks).toHaveLength(SEARCH_LIMIT);
    expect(result.more).toBe(true);
    expect((await search("anna", "Rechnung")).more).toBe(false);
  });
});

describe("the search never shows foreign content (G1, SPEC 4.1 and 4.6)", () => {
  it("finds nothing in a project without access, in none of the four places", async () => {
    const secret = await task("foreign", "Kündigung Lieferant Zebra", {
      description: "Zebra liefert ab März nicht mehr.",
    });
    await subtask("fremd", secret, "Zebra anrufen");
    await comment("fremd", secret, "Zebra hat zugestimmt.");
    const visible = await task("team", "Zebrastreifen vor dem Büro melden");

    for (const who of ["anna", "max", "tom", "chef"] as const) {
      const result = await search(who, "Zebra");
      expect(
        result.tasks.map((hit) => hit.task.id),
        who,
      ).toEqual([visible]);
      expect(JSON.stringify(result), who).not.toContain("Kündigung");
      expect(JSON.stringify(result), who).not.toContain("zugestimmt");
    }
    // The owner finds both, and each place.
    const own = await search("fremd", "Zebra");
    expect(own.tasks.map((hit) => hit.task.id).sort()).toEqual([secret, visible].sort());
    expect(own.tasks.find((hit) => hit.task.id === secret)?.fields).toEqual([
      "title",
      "description",
      "subtask",
      "comment",
    ]);
  });

  it("finds a project by name only for those who can see it", async () => {
    for (const who of ["anna", "max", "tom", "chef"] as const) {
      expect((await search(who, "Geheim")).projects, who).toEqual([]);
    }
    expect((await search("fremd", "Geheim")).projects).toMatchObject([{ name: "Geheimprojekt" }]);
    // The admin has no share in Anna's private project.
    expect((await search("chef", "Kunden")).projects).toEqual([]);
    expect((await search("max", "Kunden")).projects).toMatchObject([
      { name: "Kunden-Onboarding", role: "READ" },
    ]);
  });

  it("stops finding a task when the access is gone, and finds it again after", async () => {
    await task("private", "Vertrag Nordlicht verlängern");
    expect(await titles("max", "Nordlicht")).toEqual(["Vertrag Nordlicht verlängern"]);
    const shareWith = (users: object[]) =>
      put(t.app, `/api/projects/${projects.private}/shares`)
        .set("Cookie", cookies.anna)
        .send({ users })
        .expect(200);
    await shareWith([{ userId: ids.tom, role: "EDIT" }]);
    expect(await titles("max", "Nordlicht")).toEqual([]);
    await shareWith([
      { userId: ids.tom, role: "EDIT" },
      { userId: ids.max, role: "READ" },
    ]);
    expect(await titles("max", "Nordlicht")).toEqual(["Vertrag Nordlicht verlängern"]);
  });

  it("leaves out the trash and removed comments; finds done and archived tasks", async () => {
    const trashed = await task("private", "Polarstern löschen");
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.anna).expect(204);
    const done = await task("private", "Polarstern erledigen");
    const archived = await task("private", "Polarstern archivieren");
    const change = (id: string, changes: object) =>
      patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies.anna).send(changes).expect(200);
    await change(done, { done: true });
    await change(archived, { done: true, archived: true });
    const result = await search("anna", "Polarstern");
    expect(result.tasks.map((hit) => hit.task.title).sort()).toEqual([
      "Polarstern archivieren",
      "Polarstern erledigen",
    ]);
    expect(result.tasks.find((hit) => hit.task.id === archived)?.task.archivedAt).toEqual(
      expect.any(String),
    );
    // Back from the trash, it is found again.
    await post(t.app, `/api/tasks/${trashed}/restore`).set("Cookie", cookies.anna).expect(200);
    expect(await titles("anna", "Polarstern löschen")).toEqual(["Polarstern löschen"]);

    const commented = await task("private", "Ohne Stichwort");
    const note = await comment("anna", commented, "Hier steht Abendstern.");
    expect(await titles("anna", "Abendstern")).toEqual(["Ohne Stichwort"]);
    await del(t.app, `/api/comments/${note.body.id}`).set("Cookie", cookies.anna).expect(204);
    expect(await titles("anna", "Abendstern")).toEqual([]);
  });

  it("needs a session and a sound text", async () => {
    await get(t.app, "/api/search").query({ q: "Router" }).expect(401);
    await get(t.app, "/api/search").set("Cookie", cookies.anna).expect(400);
    await get(t.app, "/api/search")
      .query({ q: "x".repeat(101) })
      .set("Cookie", cookies.anna)
      .expect(400);
    await get(t.app, "/api/search?q=a&q=b").set("Cookie", cookies.anna).expect(400);
  });
});

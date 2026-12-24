import { type FolderInfo, FOLDERS_PER_USER, type ProjectInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Lists and folders (B5, B6). A list is a project of the kind LIST: private at first, shared
// like a project when wanted. Folders are personal: each user groups what they see.
// Cast: Anna owns a private list that Max reads and Tom edits; Tom owns a team project;
// Fremd has a private project nobody else sees; Chef is the admin.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const projects = {} as Record<"list" | "team" | "foreign", string>;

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
  const create = async (who: Who, body: object) =>
    (await post(t.app, "/api/projects").set("Cookie", cookies[who]).send(body).expect(201)).body
      .id as string;
  projects.list = await create("anna", { name: "Einkauf", visibility: "PRIVATE", kind: "LIST" });
  projects.team = await create("tom", { name: "Intern", visibility: "TEAM" });
  projects.foreign = await create("fremd", { name: "Geheim", visibility: "PRIVATE" });
  await put(t.app, `/api/projects/${projects.list}/shares`)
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

const foldersOf = async (who: Who) =>
  (await get(t.app, "/api/folders").set("Cookie", cookies[who]).expect(200)).body as FolderInfo[];
const names = (folders: FolderInfo[]) => folders.map((folder) => folder.name);
const createFolder = (who: Who, name: string) =>
  post(t.app, "/api/folders").set("Cookie", cookies[who]).send({ name });
const change = (who: Who, id: string, changes: object) =>
  patch(t.app, `/api/folders/${id}`).set("Cookie", cookies[who]).send(changes);
const place = (who: Who, project: keyof typeof projects, folderId: string | null) =>
  put(t.app, `/api/projects/${projects[project]}/folder`)
    .set("Cookie", cookies[who])
    .send({ folderId });

/** Creates a folder and returns its id. */
async function folder(who: Who, name: string): Promise<string> {
  const all = (await createFolder(who, name).expect(201)).body as FolderInfo[];
  const created = all.find((entry) => entry.name === name);
  if (!created) throw new Error("The new folder is missing from the answer");
  return created.id;
}

describe("lists (B5, B6)", () => {
  it("are projects of their own kind, private until shared", async () => {
    const mine = (await get(t.app, "/api/projects").set("Cookie", cookies.anna).expect(200))
      .body as ProjectInfo[];
    expect(mine.map((project) => [project.name, project.kind])).toEqual([
      ["Einkauf", "LIST"],
      ["Intern", "PROJECT"],
    ]);
    // A list nobody shared is seen by its owner alone.
    const own = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Nur für mich", visibility: "PRIVATE", kind: "LIST" })
      .expect(201);
    for (const who of ["max", "tom", "fremd", "chef"] as const) {
      await get(t.app, `/api/projects/${own.body.id}`).set("Cookie", cookies[who]).expect(404);
    }
  });

  it("are used together once shared: editors add and check off, readers read (B6)", async () => {
    const added = await post(t.app, `/api/projects/${projects.list}/tasks`)
      .set("Cookie", cookies.tom)
      .send({ title: "Milch" })
      .expect(201);
    await patch(t.app, `/api/tasks/${added.body.id}`)
      .set("Cookie", cookies.tom)
      .send({ done: true })
      .expect(200);
    const board = await get(t.app, `/api/projects/${projects.list}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks).toMatchObject([{ title: "Milch", done: true }]);
    await post(t.app, `/api/projects/${projects.list}/tasks`)
      .set("Cookie", cookies.max)
      .send({ title: "Brot" })
      .expect(403);
    await get(t.app, `/api/projects/${projects.list}/board`)
      .set("Cookie", cookies.fremd)
      .expect(404);
  });

  it("cannot be created as an inbox, and keep their kind", async () => {
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Zweiter Eingang", visibility: "PRIVATE", kind: "INBOX" })
      .expect(400);
    await patch(t.app, `/api/projects/${projects.list}`)
      .set("Cookie", cookies.anna)
      .send({ kind: "PROJECT" })
      .expect(400);
  });
});

describe("folders (B5)", () => {
  it("are created at the end and listed in their order", async () => {
    expect(await foldersOf("anna")).toEqual([]);
    await createFolder("anna", "  Privat  ").expect(201);
    const all = (await createFolder("anna", "Arbeit").expect(201)).body as FolderInfo[];
    expect(all).toMatchObject([
      { name: "Privat", collapsed: false, projectIds: [] },
      { name: "Arbeit", collapsed: false, projectIds: [] },
    ]);
  });

  it("hold the projects and lists the user puts into them, each in one folder", async () => {
    const work = await folder("anna", "Arbeit");
    const home = await folder("anna", "Privat");
    await place("anna", "list", home).expect(200);
    await place("anna", "team", work).expect(200);
    expect(await foldersOf("anna")).toMatchObject([
      { name: "Arbeit", projectIds: [projects.team] },
      { name: "Privat", projectIds: [projects.list] },
    ]);
    // Moving to another folder takes the list out of the first one.
    const moved = (await place("anna", "list", work).expect(200)).body as FolderInfo[];
    expect(moved).toMatchObject([
      { name: "Arbeit", projectIds: [projects.list, projects.team] },
      { name: "Privat", projectIds: [] },
    ]);
    // Out of every folder again.
    const out = (await place("anna", "list", null).expect(200)).body as FolderInfo[];
    expect(out[0]?.projectIds).toEqual([projects.team]);
    await place("anna", "list", null).expect(200);
  });

  it("are renamed, closed and moved", async () => {
    const a = await folder("anna", "A");
    const b = await folder("anna", "B");
    const c = await folder("anna", "C");
    expect(names((await change("anna", c, { position: 0 }).expect(200)).body)).toEqual([
      "C",
      "A",
      "B",
    ]);
    expect(names((await change("anna", c, { position: 1 }).expect(200)).body)).toEqual([
      "A",
      "C",
      "B",
    ]);
    // A place past the end is the end.
    expect(names((await change("anna", a, { position: 50 }).expect(200)).body)).toEqual([
      "C",
      "B",
      "A",
    ]);
    const renamed = (await change("anna", b, { name: "Büro", collapsed: true }).expect(200))
      .body as FolderInfo[];
    expect(renamed).toMatchObject([
      { name: "C" },
      { name: "Büro", collapsed: true },
      { name: "A" },
    ]);
  });

  it("go away without taking their projects along", async () => {
    const work = await folder("anna", "Arbeit");
    await place("anna", "list", work).expect(200);
    const after = (await del(t.app, `/api/folders/${work}`).set("Cookie", cookies.anna).expect(200))
      .body as FolderInfo[];
    expect(after).toEqual([]);
    await get(t.app, `/api/projects/${projects.list}`).set("Cookie", cookies.anna).expect(200);
    await del(t.app, `/api/folders/${work}`).set("Cookie", cookies.anna).expect(404);
  });

  it("never share a name within one user, whatever the letter case", async () => {
    const work = await folder("anna", "Arbeit");
    const other = await folder("anna", "Privat");
    expect((await createFolder("anna", "ARBEIT").expect(409)).body.code).toBe("NAME_TAKEN");
    expect((await change("anna", other, { name: "arbeit" }).expect(409)).body.code).toBe(
      "NAME_TAKEN",
    );
    // Keeping the own name, or changing its case, is fine. Somebody else may use the name.
    await change("anna", work, { name: "ARBEIT" }).expect(200);
    await createFolder("tom", "Arbeit").expect(201);
  });

  it("keep names unique, the limit and the order when requests come at the same moment", async () => {
    // The same name five times at once: one folder.
    const same = await Promise.all(Array.from({ length: 5 }, () => createFolder("anna", "Arbeit")));
    expect(same.map((answer) => answer.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(names(await foldersOf("anna"))).toEqual(["Arbeit"]);

    // Different names at once, two below the limit: two get in, the others are refused.
    await t.prisma.folder.createMany({
      data: Array.from({ length: FOLDERS_PER_USER - 3 }, (_, index) => ({
        userId: ids.anna,
        name: `Ordner ${index}`,
        position: index + 1,
      })),
    });
    const many = await Promise.all(
      Array.from({ length: 5 }, (_, index) => createFolder("anna", `Neu ${index}`)),
    );
    expect(many.map((answer) => answer.status).sort()).toEqual([201, 201, 400, 400, 400]);
    const all = await foldersOf("anna");
    expect(all).toHaveLength(FOLDERS_PER_USER);

    // Moves at once leave every folder at a place of its own.
    const [first, second, third] = all;
    await Promise.all([
      change("anna", first?.id ?? "", { position: 7 }),
      change("anna", second?.id ?? "", { position: 3 }),
      change("anna", third?.id ?? "", { position: 0 }),
    ]);
    const positions = (
      await t.prisma.folder.findMany({ where: { userId: ids.anna }, select: { position: true } })
    )
      .map((entry) => entry.position)
      .sort((a, b) => a - b);
    expect(positions).toEqual(Array.from({ length: FOLDERS_PER_USER }, (_, index) => index));
  });

  it("are guarded by the database against two equal names", async () => {
    await t.prisma.folder.create({ data: { userId: ids.anna, name: "Privat", position: 0 } });
    await expect(
      t.prisma.folder.create({ data: { userId: ids.anna, name: "PRIVAT", position: 1 } }),
    ).rejects.toMatchObject({ code: "P2002" });
    // Somebody else may have a folder of that name.
    await t.prisma.folder.create({ data: { userId: ids.tom, name: "Privat", position: 0 } });
  });

  it("are limited in number", async () => {
    await t.prisma.folder.createMany({
      data: Array.from({ length: FOLDERS_PER_USER }, (_, position) => ({
        userId: ids.anna,
        name: `Ordner ${position}`,
        position,
      })),
    });
    expect((await createFolder("anna", "Einer zu viel").expect(400)).body.code).toBe(
      "TOO_MANY_FOLDERS",
    );
  });
});

describe("folders are personal (B5, SPEC 4.1)", () => {
  it("lets each user keep the same list in a folder of their own", async () => {
    const annas = await folder("anna", "Privat");
    const toms = await folder("tom", "Von Anna");
    await place("anna", "list", annas).expect(200);
    await place("tom", "list", toms).expect(200);
    expect(await foldersOf("anna")).toMatchObject([
      { name: "Privat", projectIds: [projects.list] },
    ]);
    expect(await foldersOf("tom")).toMatchObject([
      { name: "Von Anna", projectIds: [projects.list] },
    ]);
    // A reader can file what they see: the folder changes nothing for anybody else.
    const maxs = await folder("max", "Lesen");
    await place("max", "list", maxs).expect(200);
    expect(await foldersOf("chef")).toEqual([]);
  });

  it("keeps a folder out of reach of everybody but its owner", async () => {
    const annas = await folder("anna", "Privat");
    for (const who of ["max", "tom", "fremd", "chef"] as const) {
      await change(who, annas, { name: "Gekapert" }).expect(404);
      await del(t.app, `/api/folders/${annas}`).set("Cookie", cookies[who]).expect(404);
    }
    // Nobody can put a project into somebody else's folder, not even a project of their own.
    await place("tom", "team", annas).expect(404);
    expect(await foldersOf("anna")).toMatchObject([{ name: "Privat", projectIds: [] }]);
  });

  it("refuses a project the user cannot see, like one that does not exist", async () => {
    const own = await folder("anna", "Privat");
    for (const who of ["anna", "chef"] as const) {
      const mine = who === "anna" ? own : await folder(who, "Admin");
      const answer = await put(t.app, `/api/projects/${projects.foreign}/folder`)
        .set("Cookie", cookies[who])
        .send({ folderId: mine })
        .expect(404);
      expect(answer.body.code).toBe("NOT_FOUND");
    }
    await put(t.app, "/api/projects/018f0000-0000-7000-8000-00000000dead/folder")
      .set("Cookie", cookies.anna)
      .send({ folderId: own })
      .expect(404);
    expect(await t.prisma.folderItem.count()).toBe(0);
  });

  it("drops a project from the folder while the user has no access, and brings it back", async () => {
    const maxs = await folder("max", "Lesen");
    await place("max", "list", maxs).expect(200);
    const shareWith = (users: object[]) =>
      put(t.app, `/api/projects/${projects.list}/shares`)
        .set("Cookie", cookies.anna)
        .send({ users })
        .expect(200);
    await shareWith([{ userId: ids.tom, role: "EDIT" }]);
    expect(await foldersOf("max")).toMatchObject([{ name: "Lesen", projectIds: [] }]);
    await shareWith([
      { userId: ids.tom, role: "EDIT" },
      { userId: ids.max, role: "READ" },
    ]);
    expect(await foldersOf("max")).toMatchObject([{ name: "Lesen", projectIds: [projects.list] }]);
  });

  it("keeps the inbox out of folders", async () => {
    const own = await folder("anna", "Privat");
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body;
    const answer = await put(t.app, `/api/projects/${inbox.id}/folder`)
      .set("Cookie", cookies.anna)
      .send({ folderId: own })
      .expect(400);
    expect(answer.body.code).toBe("INBOX_FIXED");
  });

  it("needs a session and sound input", async () => {
    const own = await folder("anna", "Privat");
    await get(t.app, "/api/folders").expect(401);
    await post(t.app, "/api/folders").send({ name: "Ohne Anmeldung" }).expect(401);
    await patch(t.app, `/api/folders/${own}`).send({ name: "Ohne Anmeldung" }).expect(401);
    await del(t.app, `/api/folders/${own}`).expect(401);
    await put(t.app, `/api/projects/${projects.list}/folder`).send({ folderId: own }).expect(401);

    await createFolder("anna", "   ").expect(400);
    await createFolder("anna", "x".repeat(61)).expect(400);
    await post(t.app, "/api/folders")
      .set("Cookie", cookies.anna)
      .send({ name: "Mit Extra", userId: ids.tom })
      .expect(400);
    await change("anna", own, { position: -1 }).expect(400);
    await change("anna", "keine-id", { name: "A" }).expect(400);
    await place("anna", "list", "keine-id").expect(400);
    await put(t.app, `/api/projects/${projects.list}/folder`)
      .set("Cookie", cookies.anna)
      .send({})
      .expect(400);
  });
});

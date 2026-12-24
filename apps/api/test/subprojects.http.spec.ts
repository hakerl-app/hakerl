import type { ProjectDetails, ProjectInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Subprojects (C9, spec 4.4): a project lies under another one, at most three levels
// deep and never in a circle. Only the owner sets it, with "Bearbeiten" in the parent. Access
// is not inherited, and a parent is named only to who may see it.
// Anna owns "Kunde Huber"; Max may edit it, Lena may read it, Fremd has no access.

type Who = "anna" | "max" | "lena" | "fremd";
let t: TestApp;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let huber: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "lena", "fremd"] as const) {
    ids[who] = (await t.createUser({ email: `${who}@example.com`, name: who })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  huber = await project("anna", "Kunde Huber");
  await put(t.app, `/api/projects/${huber}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

async function project(who: Who, name: string, kind: "PROJECT" | "LIST" = "PROJECT") {
  return (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies[who])
      .send({ name, visibility: "PRIVATE", kind })
      .expect(201)
  ).body.id as string;
}

const place = (who: Who, id: string, parentId: string | null) =>
  patch(t.app, `/api/projects/${id}`).set("Cookie", cookies[who]).send({ parentId });

const listed = async (who: Who) =>
  (await get(t.app, "/api/projects").set("Cookie", cookies[who]).expect(200)).body as ProjectInfo[];

describe("a project under another one (C9)", () => {
  it("lies under its parent, for the list and the project itself, and goes back to the top", async () => {
    const website = await project("anna", "Website");
    const placed = await place("anna", website, huber).expect(200);
    expect((placed.body as ProjectInfo).parentId).toBe(huber);
    expect((await listed("anna")).find((entry) => entry.id === website)?.parentId).toBe(huber);
    const details = (
      await get(t.app, `/api/projects/${website}`).set("Cookie", cookies.anna).expect(200)
    ).body as ProjectDetails;
    expect(details.parentId).toBe(huber);
    expect((await listed("anna")).find((entry) => entry.id === huber)?.parentId).toBeNull();

    await place("anna", website, null).expect(200);
    expect((await listed("anna")).find((entry) => entry.id === website)?.parentId).toBeNull();
  });

  it("takes a list as a child, but neither a list nor the inbox as a parent", async () => {
    const notes = await project("anna", "Notizen", "LIST");
    await place("anna", notes, huber).expect(200);
    const website = await project("anna", "Website");
    const refused = await place("anna", website, notes).expect(400);
    expect(refused.body).toMatchObject({ code: "PROJECT_PARENT_INVALID" });
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body
      .id as string;
    expect((await place("anna", website, inbox).expect(400)).body).toMatchObject({
      code: "PROJECT_PARENT_INVALID",
    });
    // The inbox itself stays where it is.
    expect((await place("anna", inbox, huber).expect(400)).body).toMatchObject({
      code: "INBOX_FIXED",
    });
  });

  it("never lies under itself or in a circle", async () => {
    expect((await place("anna", huber, huber).expect(400)).body).toMatchObject({
      code: "PROJECT_PARENT_INVALID",
    });
    const website = await project("anna", "Website");
    await place("anna", website, huber).expect(200);
    expect((await place("anna", huber, website).expect(400)).body).toMatchObject({
      code: "PROJECT_PARENT_INVALID",
    });
    const shop = await project("anna", "Shop");
    await place("anna", shop, website).expect(200);
    // Two steps round: Huber under its grandchild.
    expect((await place("anna", huber, shop).expect(400)).body).toMatchObject({
      code: "PROJECT_PARENT_INVALID",
    });
  });

  it("goes three levels deep, not four, also when a whole branch moves", async () => {
    const website = await project("anna", "Website");
    const texte = await project("anna", "Texte");
    await place("anna", website, huber).expect(200);
    await place("anna", texte, website).expect(200);
    const fourth = await project("anna", "Zu tief");
    expect((await place("anna", fourth, texte).expect(400)).body).toMatchObject({
      code: "PROJECT_PARENT_INVALID",
    });
    // A branch of two levels fits under the top level only.
    const shop = await project("anna", "Shop");
    const bilder = await project("anna", "Bilder");
    await place("anna", bilder, shop).expect(200);
    await place("anna", shop, website).expect(400);
    await place("anna", shop, huber).expect(200);
  });

  it("is set by the owner only, with „Bearbeiten“ in the parent", async () => {
    // Max owns his project and may edit Huber.
    const maxs = await project("max", "Max sein Projekt");
    await place("max", maxs, huber).expect(200);
    // Lena may only read Huber.
    const lenas = await project("lena", "Lena ihr Projekt");
    expect((await place("lena", lenas, huber).expect(403)).body).toMatchObject({
      code: "FORBIDDEN",
    });
    // For Fremd Huber does not exist.
    const fremds = await project("fremd", "Fremd sein Projekt");
    await place("fremd", fremds, huber).expect(404);
    // Max may edit Anna's projects, but placing them is the owner's choice.
    const website = await project("anna", "Website");
    await put(t.app, `/api/projects/${website}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    await place("max", website, huber).expect(403);
    // A stranger to the project itself finds nothing.
    await place("fremd", website, huber).expect(404);
    // Without a session nothing at all.
    await patch(t.app, `/api/projects/${website}`).send({ parentId: huber }).expect(401);
  });

  it("names the parent only to who may see it; access is not inherited", async () => {
    const maxs = await project("max", "Max sein Projekt");
    await place("max", maxs, huber).expect(200);
    await put(t.app, `/api/projects/${maxs}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.fremd, role: "READ" }] })
      .expect(200);
    // Fremd sees Max's project at the top, and nothing of Huber.
    const seen = await listed("fremd");
    expect(seen.map((entry) => entry.name)).toEqual(["Max sein Projekt"]);
    expect(seen[0]?.parentId).toBeNull();
    expect(JSON.stringify(seen)).not.toContain(huber);
    const details = await get(t.app, `/api/projects/${maxs}`).set("Cookie", cookies.fremd);
    expect(details.status).toBe(200);
    expect(JSON.stringify(details.body)).not.toContain(huber);
    await get(t.app, `/api/projects/${huber}`).set("Cookie", cookies.fremd).expect(404);
    // Anna sees Huber, but not Max's project under it: it is not shared with her.
    expect((await listed("anna")).map((entry) => entry.name)).not.toContain("Max sein Projekt");
  });

  it("stands at the top while its parent is in the trash, and is free once it is gone", async () => {
    const website = await project("anna", "Website");
    await place("anna", website, huber).expect(200);
    await t.prisma.project.update({ where: { id: huber }, data: { deletedAt: new Date() } });
    expect((await listed("anna")).find((entry) => entry.id === website)?.parentId).toBeNull();
    await t.prisma.project.delete({ where: { id: huber } });
    const row = await t.prisma.project.findUniqueOrThrow({ where: { id: website } });
    expect(row.parentId).toBeNull();
  });

  it("says nothing of a hidden level when the tree would be too deep", async () => {
    // Max keeps "Rahmen" for himself; "Kunde Graf" under it is shared with Anna to edit.
    const rahmen = await project("max", "Rahmen");
    const graf = await project("max", "Kunde Graf");
    await place("max", graf, rahmen).expect(200);
    await put(t.app, `/api/projects/${graf}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.anna, role: "EDIT" }] })
      .expect(200);
    expect((await listed("anna")).find((entry) => entry.id === graf)?.parentId).toBeNull();
    // Anna's project with a subproject would make four levels with the hidden one.
    const website = await project("anna", "Website");
    await place("anna", await project("anna", "Texte"), website).expect(200);
    const deep = await place("anna", website, graf).expect(400);
    // The answer is the same as for a circle: it names neither the reason nor a project.
    await place("anna", website, huber).expect(200);
    const round = await place("anna", huber, website).expect(400);
    expect(deep.body).toMatchObject({ code: "PROJECT_PARENT_INVALID" });
    expect(deep.body).toEqual(round.body);
    expect(JSON.stringify(deep.body)).not.toContain(rahmen);
  });

  it("goes back to the top by its owner, also when the owner no longer sees the parent", async () => {
    const maxs = await project("max", "Max sein Projekt");
    await place("max", maxs, huber).expect(200);
    await put(t.app, `/api/projects/${maxs}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.anna, role: "READ" }] })
      .expect(200);
    // Anna takes Max's share of Huber away: for Max his project stands at the top now, for
    // Anna it still lies under Huber.
    await put(t.app, `/api/projects/${huber}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.lena, role: "READ" }] })
      .expect(200);
    expect((await listed("max")).find((entry) => entry.id === maxs)?.parentId).toBeNull();
    expect((await listed("anna")).find((entry) => entry.id === maxs)?.parentId).toBe(huber);
    // "Keines" from Max brings it to the top for everybody.
    await place("max", maxs, null).expect(200);
    expect((await listed("anna")).find((entry) => entry.id === maxs)?.parentId).toBeNull();
  });

  it("refuses a parent that is no id", async () => {
    await place("anna", huber, "kein-projekt").expect(400);
  });
});

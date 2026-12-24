import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Tests for every rule of spec 4.1 (roles and visibility: D1, D2, D11).
// Cast: Anna owns the projects, Max and Tom are members, Chef is the system admin.

let t: TestApp;
const cookies: Record<"anna" | "max" | "tom" | "chef", string> = {
  anna: "",
  max: "",
  tom: "",
  chef: "",
};
const ids: Record<"anna" | "max" | "tom" | "chef", string> = {
  anna: "",
  max: "",
  tom: "",
  chef: "",
};

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const [key, name, role] of [
    ["anna", "Anna Kern", "MEMBER"],
    ["max", "Max Steiner", "MEMBER"],
    ["tom", "Tom Berger", "MEMBER"],
    ["chef", "Carla Chef", "ADMIN"],
  ] as const) {
    ids[key] = (await t.createUser({ email: `${key}@example.com`, name, role })).id;
    cookies[key] = await t.login(`${key}@example.com`);
  }
});

afterAll(async () => {
  await t.close();
});

async function createProject(body: object, owner: keyof typeof cookies = "anna") {
  const response = await post(t.app, "/api/projects")
    .set("Cookie", cookies[owner])
    .send(body)
    .expect(201);
  return response.body as { id: string };
}

async function listNames(who: keyof typeof cookies): Promise<string[]> {
  const response = await get(t.app, "/api/projects").set("Cookie", cookies[who]).expect(200);
  return (response.body as { name: string }[]).map((project) => project.name);
}

describe("visibility Team (SPEC 4.1)", () => {
  it("every user sees the project and may edit it", async () => {
    const project = await createProject({ name: "Kunden-Onboarding", visibility: "TEAM" });

    expect(await listNames("max")).toEqual(["Kunden-Onboarding"]);
    const seen = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(seen.body).toMatchObject({
      name: "Kunden-Onboarding",
      visibility: "TEAM",
      defaultRole: "EDIT",
      owner: { id: ids.anna, name: "Anna Kern", initials: "AK" },
      role: "EDIT",
    });
    const renamed = await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .send({ name: "Onboarding" })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: "Onboarding", role: "EDIT" });
  });

  it("with the default role Nur lesen everybody may read but not edit", async () => {
    const project = await createProject({
      name: "Handbuch",
      visibility: "TEAM",
      defaultRole: "READ",
    });

    const seen = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(seen.body).toMatchObject({ role: "READ" });
    const refused = await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .send({ name: "Gekapert" })
      .expect(403);
    expect(refused.body).toMatchObject({ code: "FORBIDDEN" });
    // The owner still edits, and a share lifts one person above the default.
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.anna)
      .send({ name: "Handbuch 2" })
      .expect(200);
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.tom, role: "EDIT" }] })
      .expect(200);
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.tom)
      .send({ name: "Handbuch 3" })
      .expect(200);
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .send({ name: "Nein" })
      .expect(403);
  });
});

describe("visibility Privat (SPEC 4.1, D11)", () => {
  it("only the owner has access until somebody is added", async () => {
    const project = await createProject({ name: "Privat", visibility: "PRIVATE" });

    expect(await listNames("anna")).toEqual(["Privat"]);
    expect(await listNames("max")).toEqual([]);
    // Without access the project does not exist: 404, not 403.
    const hidden = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(404);
    expect(hidden.body).toEqual({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Project not found",
    });
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .send({ name: "X" })
      .expect(404);
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(404);
    await post(t.app, `/api/projects/${project.id}/owner`)
      .set("Cookie", cookies.max)
      .send({ userId: ids.max })
      .expect(404);
  });

  it("explicitly added persons get exactly their role", async () => {
    const project = await createProject({ name: "Privat", visibility: "PRIVATE" });
    const shared = await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({
        users: [
          { userId: ids.max, role: "READ" },
          { userId: ids.tom, role: "EDIT" },
        ],
      })
      .expect(200);
    expect(shared.body.shares).toEqual([
      { type: "user", id: ids.max, name: "Max Steiner", role: "READ" },
      { type: "user", id: ids.tom, name: "Tom Berger", role: "EDIT" },
    ]);

    expect(await listNames("max")).toEqual(["Privat"]);
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .send({ name: "X" })
      .expect(403);
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.tom)
      .send({ name: "Privat 2" })
      .expect(200);

    // Removing the share removes the access.
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.tom, role: "EDIT" }] })
      .expect(200);
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.max).expect(404);
  });

  it("a share with a team gives its members access, and only while they are members (D1)", async () => {
    const team = await post(t.app, "/api/teams")
      .set("Cookie", cookies.chef)
      .send({ name: "Technik", memberIds: [ids.max] })
      .expect(201);
    const project = await createProject({ name: "Privat", visibility: "PRIVATE" });
    const shared = await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ teams: [{ teamId: team.body.id, role: "EDIT" }] })
      .expect(200);
    expect(shared.body.shares).toEqual([
      { type: "team", id: team.body.id, name: "Technik", role: "EDIT" },
    ]);

    const seen = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(seen.body).toMatchObject({ role: "EDIT" });
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.tom).expect(404);

    // Max leaves the team, Tom joins.
    await patch(t.app, `/api/teams/${team.body.id}`)
      .set("Cookie", cookies.chef)
      .send({ memberIds: [ids.tom] })
      .expect(200);
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.max).expect(404);
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.tom).expect(200);
  });

  it("the strongest of person share and team share counts", async () => {
    const team = await post(t.app, "/api/teams")
      .set("Cookie", cookies.chef)
      .send({ name: "Technik", memberIds: [ids.max] })
      .expect(201);
    const project = await createProject({ name: "Privat", visibility: "PRIVATE" });
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({
        users: [{ userId: ids.max, role: "READ" }],
        teams: [{ teamId: team.body.id, role: "EDIT" }],
      })
      .expect(200);
    const seen = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(seen.body).toMatchObject({ role: "EDIT" });
  });
});

describe("the admin and private projects (SPEC 4.1, D11)", () => {
  it("the admin has no insight into private projects of others, also by direct call", async () => {
    const project = await createProject({ name: "Geheim", visibility: "PRIVATE" });

    expect(await listNames("chef")).toEqual([]);
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.chef).expect(404);
    await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.chef)
      .send({ visibility: "TEAM" })
      .expect(404);
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.chef)
      .send({ users: [{ userId: ids.chef, role: "EDIT" }] })
      .expect(404);
    await post(t.app, `/api/projects/${project.id}/owner`)
      .set("Cookie", cookies.chef)
      .send({ userId: ids.chef })
      .expect(404);
    // While the owner is active, the admin route sees nothing either.
    const ownerless = await get(t.app, "/api/admin/projects/ownerless")
      .set("Cookie", cookies.chef)
      .expect(200);
    expect(ownerless.body).toEqual([]);
  });

  it("the admin cannot change the owner while the owner's account is active", async () => {
    const project = await createProject({ name: "Geheim", visibility: "PRIVATE" });
    const refused = await post(t.app, `/api/admin/projects/${project.id}/owner`)
      .set("Cookie", cookies.chef)
      .send({ userId: ids.max })
      .expect(409);
    expect(refused.body).toMatchObject({ code: "OWNER_ACTIVE" });
    await expect(
      t.prisma.project.findUniqueOrThrow({ where: { id: project.id } }),
    ).resolves.toMatchObject({ ownerId: ids.anna });
  });

  it("the admin can hand over a project once the owner's account is blocked", async () => {
    const project = await createProject({ name: "Geheim", visibility: "PRIVATE" });
    await patch(t.app, `/api/users/${ids.anna}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);

    // The admin sees name and owner only.
    const ownerless = await get(t.app, "/api/admin/projects/ownerless")
      .set("Cookie", cookies.chef)
      .expect(200);
    expect(ownerless.body).toEqual([
      {
        id: project.id,
        name: "Geheim",
        owner: { id: ids.anna, name: "Anna Kern", initials: "AK" },
      },
    ]);

    const moved = await post(t.app, `/api/admin/projects/${project.id}/owner`)
      .set("Cookie", cookies.chef)
      .send({ userId: ids.max })
      .expect(200);
    expect(moved.body).toMatchObject({ owner: { id: ids.max } });

    const seen = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(seen.body).toMatchObject({ role: "OWNER" });
    // The admin still has no access to the project itself.
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.chef).expect(404);
    const after = await get(t.app, "/api/admin/projects/ownerless")
      .set("Cookie", cookies.chef)
      .expect(200);
    expect(after.body).toEqual([]);
  });

  it("the new owner must be an active user, and members cannot use the admin routes", async () => {
    const project = await createProject({ name: "Geheim", visibility: "PRIVATE" });
    await patch(t.app, `/api/users/${ids.anna}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);
    await patch(t.app, `/api/users/${ids.tom}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);

    const blocked = await post(t.app, `/api/admin/projects/${project.id}/owner`)
      .set("Cookie", cookies.chef)
      .send({ userId: ids.tom })
      .expect(400);
    expect(blocked.body).toMatchObject({ code: "UNKNOWN_USER" });
    await post(t.app, `/api/admin/projects/${project.id}/owner`)
      .set("Cookie", cookies.chef)
      .send({ userId: "018f0000-0000-7000-8000-000000000000" })
      .expect(400);
    await post(t.app, "/api/admin/projects/018f0000-0000-7000-8000-000000000000/owner")
      .set("Cookie", cookies.chef)
      .send({ userId: ids.max })
      .expect(404);

    const member = await get(t.app, "/api/admin/projects/ownerless")
      .set("Cookie", cookies.max)
      .expect(403);
    expect(member.body).toMatchObject({ code: "FORBIDDEN" });
    await post(t.app, `/api/admin/projects/${project.id}/owner`)
      .set("Cookie", cookies.max)
      .send({ userId: ids.max })
      .expect(403);
    await get(t.app, "/api/admin/projects/ownerless").expect(401);
  });

  it("the admin is an ordinary user in team-visible projects and owns their own", async () => {
    await createProject({ name: "Offen", visibility: "TEAM" });
    await createProject({ name: "Chefsache", visibility: "PRIVATE" }, "chef");
    expect(await listNames("chef")).toEqual(["Chefsache", "Offen"]);
    expect(await listNames("anna")).toEqual(["Offen"]);
  });
});

describe("project roles (D2)", () => {
  it("only the owner changes visibility, default role and shares", async () => {
    const project = await createProject({ name: "Offen", visibility: "TEAM" });
    // Max has Bearbeiten through the visibility.
    for (const body of [{ visibility: "PRIVATE" }, { defaultRole: "READ" }]) {
      await patch(t.app, `/api/projects/${project.id}`)
        .set("Cookie", cookies.max)
        .send(body)
        .expect(403);
    }
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [] })
      .expect(403);
    await post(t.app, `/api/projects/${project.id}/owner`)
      .set("Cookie", cookies.max)
      .send({ userId: ids.max })
      .expect(403);

    const closed = await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.anna)
      .send({ visibility: "PRIVATE" })
      .expect(200);
    expect(closed.body).toMatchObject({ visibility: "PRIVATE", role: "OWNER" });
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.max).expect(404);
  });

  it("the owner hands the project over and keeps Bearbeiten", async () => {
    const project = await createProject({ name: "Privat", visibility: "PRIVATE" });
    const moved = await post(t.app, `/api/projects/${project.id}/owner`)
      .set("Cookie", cookies.anna)
      .send({ userId: ids.max })
      .expect(200);
    expect(moved.body).toMatchObject({
      owner: { id: ids.max },
      role: "EDIT",
      shares: [{ type: "user", id: ids.anna, role: "EDIT" }],
    });
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [] })
      .expect(403);
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.max)
      .send({ users: [] })
      .expect(200);
    await get(t.app, `/api/projects/${project.id}`).set("Cookie", cookies.anna).expect(404);
  });

  it("rejects shares with unknown persons or teams and invalid roles", async () => {
    const project = await createProject({ name: "Privat", visibility: "PRIVATE" });
    const ghost = "018f0000-0000-7000-8000-000000000000";
    const unknownUser = await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ghost, role: "EDIT" }] })
      .expect(400);
    expect(unknownUser.body).toMatchObject({ code: "UNKNOWN_USER" });
    const unknownTeam = await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ teams: [{ teamId: ghost, role: "EDIT" }] })
      .expect(400);
    expect(unknownTeam.body).toMatchObject({ code: "UNKNOWN_TEAM" });
    // Nobody can be made owner through a share.
    await put(t.app, `/api/projects/${project.id}/shares`)
      .set("Cookie", cookies.anna)
      .send({ users: [{ userId: ids.max, role: "OWNER" }] })
      .expect(400);
    expect(await t.prisma.projectMember.count()).toBe(0);
  });

  it("requires a sign-in and valid input", async () => {
    await get(t.app, "/api/projects").expect(401);
    await post(t.app, "/api/projects").send({ name: "X", visibility: "TEAM" }).expect(401);
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Ohne Sichtbarkeit" })
      .expect(400);
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "", visibility: "TEAM" })
      .expect(400);
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "X", visibility: "PUBLIC" })
      .expect(400);
    await get(t.app, "/api/projects/keine-uuid").set("Cookie", cookies.anna).expect(400);
  });
});

describe("customer of a project (C16, SPEC 4.5)", () => {
  it("a project can have a customer; archived customers stay but cannot be newly chosen", async () => {
    const acme = await post(t.app, "/api/customers")
      .set("Cookie", cookies.chef)
      .send({ name: "ACME", code: "ACME" })
      .expect(201);
    const zeller = await post(t.app, "/api/customers")
      .set("Cookie", cookies.chef)
      .send({ name: "Zeller", code: "ZEL" })
      .expect(201);

    const project = await createProject({
      name: "Onboarding",
      visibility: "TEAM",
      customerId: acme.body.id,
    });
    const seen = await get(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(seen.body.customer).toEqual({
      id: acme.body.id,
      name: "ACME",
      code: "ACME",
      status: "ACTIVE",
    });

    // Archive both customers.
    for (const customer of [acme, zeller]) {
      await patch(t.app, `/api/customers/${customer.body.id}`)
        .set("Cookie", cookies.chef)
        .send({ status: "ARCHIVED" })
        .expect(200);
    }
    // The archived customer stays visible on the old project, even through other edits.
    const renamed = await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.anna)
      .send({ name: "Onboarding ACME", customerId: acme.body.id })
      .expect(200);
    expect(renamed.body.customer).toMatchObject({ code: "ACME", status: "ARCHIVED" });
    // But it cannot be chosen anew.
    const refused = await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.anna)
      .send({ customerId: zeller.body.id })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "CUSTOMER_ARCHIVED" });
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Neu", visibility: "TEAM", customerId: zeller.body.id })
      .expect(400);
    const unknown = await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Neu", visibility: "TEAM", customerId: "018f0000-0000-7000-8000-000000000000" })
      .expect(400);
    expect(unknown.body).toMatchObject({ code: "UNKNOWN_CUSTOMER" });

    // The customer can be removed.
    const cleared = await patch(t.app, `/api/projects/${project.id}`)
      .set("Cookie", cookies.anna)
      .send({ customerId: null })
      .expect(200);
    expect(cleared.body.customer).toBeNull();
  });
});

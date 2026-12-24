import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, patch, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

let t: TestApp;
let admin: string;
let member: string;
let annaId: string;
let maxId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  annaId = (await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" }))
    .id;
  maxId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
});

afterAll(async () => {
  await t.close();
});

describe("teams (D1)", () => {
  it("lets an admin create a team with members and everybody read it", async () => {
    const created = await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: " Technik ", memberIds: [maxId, annaId, maxId] })
      .expect(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      name: "Technik",
      members: [
        { id: annaId, name: "Anna Kern", initials: "AK" },
        { id: maxId, name: "Max Steiner", initials: "MS" },
      ],
    });

    const list = await get(t.app, "/api/teams").set("Cookie", member).expect(200);
    expect(list.body).toEqual([created.body]);
    // Members are listed with name and initials only.
    expect(JSON.stringify(list.body)).not.toMatch(/@example\.com|password|role/);
  });

  it("renames a team and replaces its members", async () => {
    const team = await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: "Technik", memberIds: [annaId, maxId] })
      .expect(201);
    const updated = await patch(t.app, `/api/teams/${team.body.id}`)
      .set("Cookie", admin)
      .send({ name: "Außendienst", memberIds: [maxId] })
      .expect(200);
    expect(updated.body).toMatchObject({ name: "Außendienst", members: [{ id: maxId }] });

    // Only the name: the members stay.
    const renamed = await patch(t.app, `/api/teams/${team.body.id}`)
      .set("Cookie", admin)
      .send({ name: "Service" })
      .expect(200);
    expect(renamed.body.members).toHaveLength(1);
  });

  it("deletes a team without deleting its members", async () => {
    const team = await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: "Technik", memberIds: [maxId] })
      .expect(201);
    await del(t.app, `/api/teams/${team.body.id}`).set("Cookie", admin).expect(204);
    await del(t.app, `/api/teams/${team.body.id}`).set("Cookie", admin).expect(404);
    expect(await t.prisma.user.count()).toBe(2);
    expect(await t.prisma.teamMember.count()).toBe(0);
  });

  it("rejects duplicate names, unknown members and invalid input", async () => {
    await post(t.app, "/api/teams").set("Cookie", admin).send({ name: "Technik" }).expect(201);
    const duplicate = await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: "Technik" })
      .expect(409);
    expect(duplicate.body).toMatchObject({ code: "NAME_TAKEN" });

    const unknown = await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: "Geister", memberIds: ["018f0000-0000-7000-8000-000000000000"] })
      .expect(400);
    expect(unknown.body).toMatchObject({ code: "UNKNOWN_USER" });
    expect(await t.prisma.team.count()).toBe(1);

    await post(t.app, "/api/teams").set("Cookie", admin).send({ name: "" }).expect(400);
    await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: "X", memberIds: ["keine-uuid"] })
      .expect(400);
    await patch(t.app, "/api/teams/018f0000-0000-7000-8000-000000000000")
      .set("Cookie", admin)
      .send({ name: "X" })
      .expect(404);
  });

  it("refuses changes to members and anonymous callers", async () => {
    const team = await post(t.app, "/api/teams")
      .set("Cookie", admin)
      .send({ name: "Technik" })
      .expect(201);
    const calls = [
      post(t.app, "/api/teams").send({ name: "Eigenes Team" }),
      patch(t.app, `/api/teams/${team.body.id}`).send({ memberIds: [maxId] }),
      del(t.app, `/api/teams/${team.body.id}`),
    ];
    for (const call of calls) {
      const response = await call.set("Cookie", member).expect(403);
      expect(response.body).toMatchObject({ code: "FORBIDDEN" });
    }
    await get(t.app, "/api/teams").expect(401);
    await post(t.app, "/api/teams").send({ name: "X" }).expect(401);
    await expect(t.prisma.team.findMany({ include: { members: true } })).resolves.toMatchObject([
      { name: "Technik", members: [] },
    ]);
  });
});

describe("customer list (C16, SPEC 4.5)", () => {
  it("lets an admin create customers and everybody read them, sorted by name", async () => {
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Zeller GmbH", code: "zel" })
      .expect(201);
    const acme = await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: " ACME Handel ", code: " acme " })
      .expect(201);
    expect(acme.body).toEqual({
      id: expect.any(String),
      name: "ACME Handel",
      code: "ACME",
      status: "ACTIVE",
    });

    const list = await get(t.app, "/api/customers").set("Cookie", member).expect(200);
    expect(list.body.map((customer: { code: string }) => customer.code)).toEqual(["ACME", "ZEL"]);
  });

  it("archives instead of deleting: archived customers stay listed but can be filtered out", async () => {
    const customer = await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Alt & Söhne", code: "ALT" })
      .expect(201);
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Neu AG", code: "NEU" })
      .expect(201);

    const archived = await patch(t.app, `/api/customers/${customer.body.id}`)
      .set("Cookie", admin)
      .send({ status: "ARCHIVED" })
      .expect(200);
    expect(archived.body).toMatchObject({ status: "ARCHIVED" });

    const all = await get(t.app, "/api/customers").set("Cookie", member).expect(200);
    expect(all.body).toHaveLength(2);
    const active = await get(t.app, "/api/customers?status=ACTIVE")
      .set("Cookie", member)
      .expect(200);
    expect(active.body.map((entry: { code: string }) => entry.code)).toEqual(["NEU"]);
    await get(t.app, "/api/customers?status=GONE").set("Cookie", member).expect(400);

    // There is no route to delete a customer.
    await del(t.app, `/api/customers/${customer.body.id}`).set("Cookie", admin).expect(404);
    await patch(t.app, `/api/customers/${customer.body.id}`)
      .set("Cookie", admin)
      .send({ status: "ACTIVE" })
      .expect(200);
  });

  it("rejects duplicate names and codes and invalid codes", async () => {
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "ACME", code: "ACME" })
      .expect(201);
    const sameCode = await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Andere", code: "acme" })
      .expect(409);
    expect(sameCode.body).toMatchObject({ code: "NAME_TAKEN" });
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "ACME", code: "AC2" })
      .expect(409);
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Leer", code: "" })
      .expect(400);
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Zeichen", code: "A B" })
      .expect(400);
    await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "Zu lang", code: "X".repeat(17) })
      .expect(400);
    await patch(t.app, "/api/customers/018f0000-0000-7000-8000-000000000000")
      .set("Cookie", admin)
      .send({ name: "X" })
      .expect(404);
  });

  it("refuses changes to members and anonymous callers", async () => {
    const customer = await post(t.app, "/api/customers")
      .set("Cookie", admin)
      .send({ name: "ACME", code: "ACME" })
      .expect(201);
    const created = await post(t.app, "/api/customers")
      .set("Cookie", member)
      .send({ name: "Eigener", code: "EIG" })
      .expect(403);
    expect(created.body).toMatchObject({ code: "FORBIDDEN" });
    await patch(t.app, `/api/customers/${customer.body.id}`)
      .set("Cookie", member)
      .send({ status: "ARCHIVED" })
      .expect(403);
    await get(t.app, "/api/customers").expect(401);
    await post(t.app, "/api/customers").send({ name: "X", code: "X" }).expect(401);
    await expect(t.prisma.customer.findMany()).resolves.toMatchObject([
      { name: "ACME", status: "ACTIVE" },
    ]);
  });
});

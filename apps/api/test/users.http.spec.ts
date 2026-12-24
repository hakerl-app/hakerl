import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { UsersService } from "../src/users/users.service.js";
import { createTestApp, get, PASSWORD, patch, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

let t: TestApp;
let admin: string;
let member: string;
let memberId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
});

afterAll(async () => {
  await t.close();
});

describe("user administration (I1)", () => {
  it("lists all accounts for an admin, without secrets", async () => {
    const response = await get(t.app, "/api/users").set("Cookie", admin).expect(200);
    expect(response.body).toEqual([
      {
        id: expect.any(String),
        email: "admin@example.com",
        name: "Anna Kern",
        initials: "AK",
        role: "ADMIN",
        disabled: false,
        mustChangePassword: false,
        lockedUntil: null,
        twoFactor: false,
        microsoft: false,
        createdAt: expect.any(String),
      },
      expect.objectContaining({ email: "mitglied@example.com", role: "MEMBER", initials: "MS" }),
    ]);
    expect(JSON.stringify(response.body)).not.toMatch(/argon2|password_hash|passwordHash/);
  });

  it("creates a user with a temporary password that must be changed", async () => {
    const created = await post(t.app, "/api/users")
      .set("Cookie", admin)
      .send({ email: "Neu@Example.com", name: "Tom Berger" })
      .expect(201);
    expect(created.body.user).toMatchObject({
      email: "neu@example.com",
      name: "Tom Berger",
      initials: "TB",
      role: "MEMBER",
      mustChangePassword: true,
    });
    expect(created.body.temporaryPassword).toMatch(/^[A-HJ-NP-Za-km-z2-9]{20}$/);

    // The new user can sign in with it and is then asked to change it.
    const cookie = await t.login("neu@example.com", created.body.temporaryPassword);
    const me = await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(200);
    expect(me.body).toMatchObject({ mustChangePassword: true });
  });

  it("rejects a taken address and invalid input", async () => {
    const taken = await post(t.app, "/api/users")
      .set("Cookie", admin)
      .send({ email: "MITGLIED@example.com", name: "Doppelt" })
      .expect(409);
    expect(taken.body).toMatchObject({ code: "EMAIL_TAKEN" });
    await post(t.app, "/api/users")
      .set("Cookie", admin)
      .send({ email: "kaputt", name: "X" })
      .expect(400);
    await post(t.app, "/api/users")
      .set("Cookie", admin)
      .send({ email: "x@example.com" })
      .expect(400);
    // Unknown fields are refused: nobody sets a password or a hash through this route.
    await post(t.app, "/api/users")
      .set("Cookie", admin)
      .send({ email: "x@example.com", name: "X", passwordHash: "abc" })
      .expect(400);
  });

  it("blocks an account: sessions end at once and sign-in is refused", async () => {
    const blocked = await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(200);
    expect(blocked.body).toMatchObject({ disabled: true });

    await get(t.app, "/api/auth/me").set("Cookie", member).expect(401);
    const login = await post(t.app, "/api/auth/login")
      .send({ email: "mitglied@example.com", password: PASSWORD })
      .expect(403);
    expect(login.body).toMatchObject({ code: "ACCOUNT_DISABLED" });

    await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ disabled: false })
      .expect(200);
    await t.login("mitglied@example.com");
  });

  it("changes role, name and initials", async () => {
    const promoted = await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ role: "ADMIN", name: "Max S.", initials: "mx" })
      .expect(200);
    expect(promoted.body).toMatchObject({ role: "ADMIN", name: "Max S.", initials: "MX" });
    // The promoted user may now use the administration.
    await get(t.app, "/api/users").set("Cookie", member).expect(200);
  });

  it("resets a password: temporary password, all sessions ended, lock lifted", async () => {
    await t.prisma.user.update({
      where: { id: memberId },
      data: { lockedUntil: new Date(Date.now() + 600_000), failedLoginCount: 3 },
    });
    const reset = await post(t.app, `/api/users/${memberId}/reset-password`)
      .set("Cookie", admin)
      .expect(200);
    expect(reset.body.user).toMatchObject({ mustChangePassword: true, lockedUntil: null });

    await get(t.app, "/api/auth/me").set("Cookie", member).expect(401);
    await post(t.app, "/api/auth/login")
      .send({ email: "mitglied@example.com", password: PASSWORD })
      .expect(401);
    const cookie = await t.login("mitglied@example.com", reset.body.temporaryPassword);
    const blocked = await get(t.app, "/api/auth/sessions").set("Cookie", cookie).expect(403);
    expect(blocked.body).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });
  });

  it("keeps the system manageable: admins cannot block or demote themselves", async () => {
    const adminId = (
      await t.prisma.user.findUniqueOrThrow({ where: { email: "admin@example.com" } })
    ).id;

    const selfBlock = await patch(t.app, `/api/users/${adminId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(400);
    expect(selfBlock.body).toMatchObject({ code: "OWN_ACCOUNT" });
    const selfDemote = await patch(t.app, `/api/users/${adminId}`)
      .set("Cookie", admin)
      .send({ role: "MEMBER" })
      .expect(400);
    expect(selfDemote.body).toMatchObject({ code: "OWN_ACCOUNT" });

    // Harmless changes to the own account stay possible.
    await patch(t.app, `/api/users/${adminId}`)
      .set("Cookie", admin)
      .send({ name: "Anna K." })
      .expect(200);
    await expect(
      t.prisma.user.findUniqueOrThrow({ where: { id: adminId } }),
    ).resolves.toMatchObject({
      role: "ADMIN",
      disabledAt: null,
    });
  });

  it("never leaves the system without an active admin (any caller of the service)", async () => {
    const users = t.app.get(UsersService);
    const adminId = (
      await t.prisma.user.findUniqueOrThrow({ where: { email: "admin@example.com" } })
    ).id;

    // Called from outside HTTP (e.g. a future CLI command) with another actor.
    await expect(users.update(memberId, adminId, { disabled: true })).rejects.toMatchObject({
      response: { code: "LAST_ADMIN" },
    });
    await expect(users.update(memberId, adminId, { role: "MEMBER" })).rejects.toMatchObject({
      response: { code: "LAST_ADMIN" },
    });

    // With a second active admin the first one may be blocked.
    const second = await t.createUser({ email: "zweiter@example.com", role: "ADMIN" });
    await expect(users.update(second.id, adminId, { disabled: true })).resolves.toMatchObject({
      disabled: true,
    });
    // A blocked admin does not count: now "zweiter" is the last active one.
    await expect(users.update(memberId, second.id, { disabled: true })).rejects.toMatchObject({
      response: { code: "LAST_ADMIN" },
    });
  });

  it("answers 404 for unknown users and 400 for malformed ids", async () => {
    const unknown = "018f0000-0000-7000-8000-000000000000";
    await patch(t.app, `/api/users/${unknown}`)
      .set("Cookie", admin)
      .send({ name: "X" })
      .expect(404);
    await post(t.app, `/api/users/${unknown}/reset-password`).set("Cookie", admin).expect(404);
    await patch(t.app, "/api/users/keine-uuid")
      .set("Cookie", admin)
      .send({ name: "X" })
      .expect(400);
  });
});

describe("members and the administration (Phase 1: API refuses direct calls)", () => {
  it("refuses every administration route to a member", async () => {
    const calls = [
      get(t.app, "/api/users"),
      post(t.app, "/api/users").send({ email: "x@example.com", name: "X" }),
      patch(t.app, `/api/users/${memberId}`).send({ role: "ADMIN" }),
      post(t.app, `/api/users/${memberId}/reset-password`),
    ];
    for (const call of calls) {
      const response = await call.set("Cookie", member).expect(403);
      expect(response.body).toEqual({ statusCode: 403, code: "FORBIDDEN", message: "Not allowed" });
    }
    // Nothing happened.
    expect(await t.prisma.user.count()).toBe(2);
    await expect(
      t.prisma.user.findUniqueOrThrow({ where: { id: memberId } }),
    ).resolves.toMatchObject({ role: "MEMBER" });
  });

  it("refuses the administration to anonymous callers", async () => {
    await get(t.app, "/api/users").expect(401);
    await post(t.app, "/api/users").send({ email: "x@example.com", name: "X" }).expect(401);
  });
});

describe("directory of people", () => {
  it("shows every signed-in user the active accounts with name and initials only", async () => {
    await t.createUser({ email: "weg@example.com", name: "Wanda Weg" });
    await t.prisma.user.update({
      where: { email: "weg@example.com" },
      data: { disabledAt: new Date() },
    });

    const response = await get(t.app, "/api/directory/users").set("Cookie", member).expect(200);
    expect(response.body).toEqual([
      { id: expect.any(String), name: "Anna Kern", initials: "AK" },
      { id: memberId, name: "Max Steiner", initials: "MS" },
    ]);
    await get(t.app, "/api/directory/users").expect(401);
  });
});

describe("own profile (J5)", () => {
  it("lets every user change name, initials, time zone and appearance", async () => {
    const response = await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({
        name: "Max Steiner-Huber",
        initials: "msh",
        timezone: "Europe/Berlin",
        theme: { template: "petrol", mode: "dark" },
      })
      .expect(200);
    expect(response.body).toMatchObject({
      name: "Max Steiner-Huber",
      initials: "MSH",
      timezone: "Europe/Berlin",
      theme: { template: "petrol", mode: "dark" },
      role: "MEMBER",
    });
    const me = await get(t.app, "/api/auth/me").set("Cookie", member).expect(200);
    expect(me.body.theme).toEqual({
      template: "petrol",
      mode: "dark",
      background: "waves",
      blur: "soft",
    });
  });

  it("stores the picture behind the pages; left out it stays, unknown ones are refused (V72)", async () => {
    const save = (theme: object) =>
      patch(t.app, "/api/profile").set("Cookie", member).send({ theme });
    const chosen = { template: "petrol", mode: "dark", background: "leaves" };
    expect((await save(chosen).expect(200)).body.theme).toEqual({ ...chosen, blur: "soft" });
    const kept = await save({ template: "tanne", mode: "light" }).expect(200);
    expect(kept.body.theme).toEqual({
      template: "tanne",
      mode: "light",
      background: "leaves",
      blur: "soft",
    });
    await save({ ...chosen, background: "katzen" }).expect(400);
    // The blur (V76) is kept the same way when it is left out.
    await save({ ...chosen, blur: "strong" }).expect(200);
    const blurred = await save(chosen).expect(200);
    expect(blurred.body.theme).toEqual({ ...chosen, blur: "strong" });
    await save({ ...chosen, blur: "sehr" }).expect(400);
  });

  it("changes only the own account and never role or address", async () => {
    await patch(t.app, "/api/profile").set("Cookie", member).send({ role: "ADMIN" }).expect(400);
    await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ email: "anders@example.com" })
      .expect(400);
    await patch(t.app, "/api/profile").set("Cookie", member).send({ name: "Nur ich" }).expect(200);
    const users = await t.prisma.user.findMany({ orderBy: { email: "asc" } });
    expect(users.map((user) => [user.email, user.name, user.role])).toEqual([
      ["admin@example.com", "Anna Kern", "ADMIN"],
      ["mitglied@example.com", "Nur ich", "MEMBER"],
    ]);
  });

  it("keeps effects, sounds, the after-hours guard and the voice of the AI per user (J6, B13, K17)", async () => {
    // A new account: effects and sounds on, the guard off, the AI factual.
    const before = await get(t.app, "/api/auth/me").set("Cookie", member).expect(200);
    expect(before.body).toMatchObject({
      effectsEnabled: true,
      soundsEnabled: true,
      afterHoursGuard: false,
      aiTone: "FACTUAL",
    });
    const changed = await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ effectsEnabled: false, soundsEnabled: false, afterHoursGuard: true, aiTone: "ZEN" })
      .expect(200);
    expect(changed.body).toMatchObject({
      effectsEnabled: false,
      soundsEnabled: false,
      afterHoursGuard: true,
      aiTone: "ZEN",
    });
    // Only the own account; the admin keeps the defaults.
    expect((await get(t.app, "/api/auth/me").set("Cookie", admin).expect(200)).body).toMatchObject({
      effectsEnabled: true,
      aiTone: "FACTUAL",
    });
    await patch(t.app, "/api/profile").set("Cookie", member).send({ aiTone: "LAUT" }).expect(400);
    await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ effectsEnabled: "ja" })
      .expect(400);
    await patch(t.app, "/api/profile").send({ soundsEnabled: true }).expect(401);
  });

  it("keeps the keys of one letter per user, and names them in the information (W5, I6)", async () => {
    expect((await get(t.app, "/api/auth/me").set("Cookie", member).expect(200)).body).toMatchObject(
      { singleKeyShortcuts: true },
    );
    const changed = await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ singleKeyShortcuts: false })
      .expect(200);
    expect(changed.body).toMatchObject({ singleKeyShortcuts: false });
    const information = await get(t.app, "/api/me/data-export").set("Cookie", member).expect(200);
    expect((JSON.parse(information.text) as { settings: unknown }).settings).toMatchObject({
      singleKeyShortcuts: false,
    });
    expect((await get(t.app, "/api/auth/me").set("Cookie", admin).expect(200)).body).toMatchObject({
      singleKeyShortcuts: true,
    });
    await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ singleKeyShortcuts: "aus" })
      .expect(400);
  });

  it("validates time zone and colour template", async () => {
    await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ timezone: "Mars/Olympus" })
      .expect(400);
    await patch(t.app, "/api/profile")
      .set("Cookie", member)
      .send({ theme: { template: "neon", mode: "dark" } })
      .expect(400);
    await patch(t.app, "/api/profile").send({ name: "X" }).expect(401);
  });
});

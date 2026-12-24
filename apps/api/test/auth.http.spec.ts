import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, PASSWORD, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
});

afterAll(async () => {
  await t.close();
});

describe("sign-in (I2, SPEC 4.8)", () => {
  it("signs in with the right password and sets an httpOnly SameSite=Lax cookie", async () => {
    await t.createUser({ email: "anna@example.com", name: "Anna Kern" });
    const response = await post(t.app, "/api/auth/login")
      .send({ email: " Anna@Example.com ", password: PASSWORD })
      .expect(200);

    expect(response.body).toEqual({
      id: expect.any(String),
      email: "anna@example.com",
      name: "Anna Kern",
      initials: "AK",
      role: "MEMBER",
      mustChangePassword: false,
      timezone: "Europe/Vienna",
      language: "de",
      theme: { template: "stahlblau", mode: "system", background: "waves", blur: "soft" },
      effectsEnabled: true,
      soundsEnabled: true,
      afterHoursGuard: false,
      singleKeyShortcuts: true,
      aiTone: "FACTUAL",
    });
    const cookie = (response.headers["set-cookie"] as unknown as string[])[0] ?? "";
    expect(cookie).toMatch(/^hakerl_session=[\w-]{43};/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    // Plain HTTP in this test: no Secure flag, or the browser would drop the cookie.
    expect(cookie).not.toContain("Secure");
    // Only a hash of the token is stored.
    const [session] = await t.prisma.session.findMany();
    expect(cookie).not.toContain(session?.tokenHash);
  });

  it("marks the cookie Secure behind HTTPS", async () => {
    await t.createUser({ email: "anna@example.com" });
    const response = await post(t.app, "/api/auth/login")
      .set("X-Forwarded-Proto", "https")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(200);
    expect((response.headers["set-cookie"] as unknown as string[])[0]).toContain("Secure");
  });

  it("gives the same answer for a wrong password and an unknown address", async () => {
    await t.createUser({ email: "anna@example.com" });
    const wrong = await post(t.app, "/api/auth/login")
      .send({ email: "anna@example.com", password: "falsches-passwort" })
      .expect(401);
    const unknown = await post(t.app, "/api/auth/login")
      .send({ email: "niemand@example.com", password: "falsches-passwort" })
      .expect(401);

    expect(wrong.body).toEqual({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
      message: "E-mail address or password is wrong",
    });
    expect(unknown.body).toEqual(wrong.body);
    expect(wrong.headers["set-cookie"]).toBeUndefined();
  });

  it("locks the account for 15 minutes after five wrong passwords", async () => {
    await t.createUser({ email: "anna@example.com" });
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await post(t.app, "/api/auth/login")
        .send({ email: "anna@example.com", password: `falsch-nummer-${attempt}` })
        .expect(401);
    }

    // Now even the right password is refused.
    const locked = await post(t.app, "/api/auth/login")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(429);
    expect(locked.body).toMatchObject({ code: "ACCOUNT_LOCKED" });
    expect(locked.body.retryAfterSeconds).toBeGreaterThan(14 * 60);
    expect(locked.body.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);

    const user = await t.prisma.user.findUniqueOrThrow({ where: { email: "anna@example.com" } });
    const remaining = (user.lockedUntil?.getTime() ?? 0) - Date.now();
    expect(remaining).toBeGreaterThan(14 * MINUTE);
    expect(remaining).toBeLessThanOrEqual(15 * MINUTE);
  });

  it("lets the user in again once the lock has passed, with a fresh count", async () => {
    await t.createUser({ email: "anna@example.com" });
    await t.prisma.user.update({
      where: { email: "anna@example.com" },
      data: { lockedUntil: new Date(Date.now() - 1000), failedLoginCount: 0 },
    });
    await post(t.app, "/api/auth/login")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(200);
    await expect(
      t.prisma.user.findUniqueOrThrow({ where: { email: "anna@example.com" } }),
    ).resolves.toMatchObject({ lockedUntil: null, failedLoginCount: 0 });
  });

  it("four wrong passwords do not lock, and a success resets the count", async () => {
    await t.createUser({ email: "anna@example.com" });
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await post(t.app, "/api/auth/login")
        .send({ email: "anna@example.com", password: "falsches-passwort" })
        .expect(401);
    }
    await post(t.app, "/api/auth/login")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(200);
    await expect(
      t.prisma.user.findUniqueOrThrow({ where: { email: "anna@example.com" } }),
    ).resolves.toMatchObject({ failedLoginCount: 0, lockedUntil: null });
  });

  it("refuses a blocked account, but only to someone who knows the password", async () => {
    await t.createUser({ email: "gesperrt@example.com" });
    await t.prisma.user.update({
      where: { email: "gesperrt@example.com" },
      data: { disabledAt: new Date() },
    });
    const right = await post(t.app, "/api/auth/login")
      .send({ email: "gesperrt@example.com", password: PASSWORD })
      .expect(403);
    expect(right.body).toMatchObject({ code: "ACCOUNT_DISABLED" });
    const wrong = await post(t.app, "/api/auth/login")
      .send({ email: "gesperrt@example.com", password: "falsches-passwort" })
      .expect(401);
    expect(wrong.body).toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("validates the request body", async () => {
    await post(t.app, "/api/auth/login").send({ email: "anna@example.com" }).expect(400);
    await post(t.app, "/api/auth/login").send({}).expect(400);
  });

  it("limits sign-in attempts per address to ten a minute", async () => {
    const statuses: number[] = [];
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const response = await post(t.app, "/api/auth/login")
        .set("X-Forwarded-For", "203.0.113.7")
        .send({ email: `niemand-${attempt}@example.com`, password: "falsches-passwort" });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 401));
    expect(statuses[10]).toBe(429);
  });
});

describe("sessions (I2, SPEC 4.8)", () => {
  it("requires a sign-in for every route except the public ones", async () => {
    const anonymous = await get(t.app, "/api/auth/me").expect(401);
    expect(anonymous.body).toEqual({
      statusCode: 401,
      code: "UNAUTHENTICATED",
      message: "Sign-in required",
    });
    await get(t.app, "/api/auth/sessions").expect(401);
    await get(t.app, "/api/auth/me")
      .set("Cookie", "hakerl_session=erfunden-erfunden-erfunden-123")
      .expect(401);
    await get(t.app, "/api/health").expect(200);
  });

  it("reports the signed-in user and never the password hash", async () => {
    await t.createUser({ email: "anna@example.com", name: "Anna Kern" });
    const cookie = await t.login("anna@example.com");
    const me = await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(200);
    expect(me.body).toMatchObject({ email: "anna@example.com", initials: "AK" });
    expect(JSON.stringify(me.body)).not.toMatch(/argon2|passwordHash|password_hash/);
  });

  it("ends the session on sign-out", async () => {
    await t.createUser({ email: "anna@example.com" });
    const cookie = await t.login("anna@example.com");
    const response = await post(t.app, "/api/auth/logout").set("Cookie", cookie).expect(204);
    expect((response.headers["set-cookie"] as unknown as string[])[0]).toMatch(
      /^hakerl_session=;.*Expires=Thu, 01 Jan 1970/,
    );
    await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(401);
    expect(await t.prisma.session.count()).toBe(0);
  });

  it("expires a session after 30 days without use", async () => {
    await t.createUser({ email: "anna@example.com" });
    const cookie = await t.login("anna@example.com");

    await t.prisma.session.updateMany({ data: { lastUsedAt: new Date(Date.now() - 29 * DAY) } });
    await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(200);
    // Use extends the session.
    const [touched] = await t.prisma.session.findMany();
    expect(Date.now() - (touched?.lastUsedAt.getTime() ?? 0)).toBeLessThan(MINUTE);

    await t.prisma.session.updateMany({
      data: { lastUsedAt: new Date(Date.now() - 30 * DAY - MINUTE) },
    });
    await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(401);
    expect(await t.prisma.session.count()).toBe(0);
  });

  it("signs a user out everywhere as soon as the account is blocked", async () => {
    await t.createUser({ email: "anna@example.com" });
    const cookie = await t.login("anna@example.com");
    await t.prisma.user.update({
      where: { email: "anna@example.com" },
      data: { disabledAt: new Date() },
    });
    await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(401);
  });

  it("lists the user's own sessions and marks the current one", async () => {
    await t.createUser({ email: "anna@example.com" });
    await t.createUser({ email: "fremd@example.com" });
    const first = await t.login("anna@example.com");
    const second = await t.login("anna@example.com");
    await t.login("fremd@example.com");

    const list = await get(t.app, "/api/auth/sessions").set("Cookie", second).expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((session: { current: boolean }) => session.current)).toHaveLength(1);
    expect(Object.keys(list.body[0]).sort()).toEqual(
      ["createdAt", "current", "id", "ip", "lastUsedAt", "userAgent"].sort(),
    );

    // Ending the other session signs that browser out.
    const other = list.body.find((session: { current: boolean }) => !session.current) as {
      id: string;
    };
    await del(t.app, `/api/auth/sessions/${other.id}`).set("Cookie", second).expect(204);
    await get(t.app, "/api/auth/me").set("Cookie", first).expect(401);
    await get(t.app, "/api/auth/me").set("Cookie", second).expect(200);
  });

  it("does not let a user end someone else's session", async () => {
    await t.createUser({ email: "anna@example.com" });
    await t.createUser({ email: "fremd@example.com" });
    const anna = await t.login("anna@example.com");
    const foreign = await t.login("fremd@example.com");
    const annaSession = await t.prisma.session.findFirstOrThrow({
      where: { user: { email: "anna@example.com" } },
    });

    const response = await del(t.app, `/api/auth/sessions/${annaSession.id}`)
      .set("Cookie", foreign)
      .expect(404);
    expect(response.body).toMatchObject({ code: "NOT_FOUND" });
    await get(t.app, "/api/auth/me").set("Cookie", anna).expect(200);
    await del(t.app, "/api/auth/sessions/keine-uuid").set("Cookie", foreign).expect(400);
  });
});

describe("temporary and changed passwords (SPEC 4.8)", () => {
  it("allows only the password change while a temporary password is in place", async () => {
    await t.createUser({ email: "neu@example.com", mustChangePassword: true });
    const cookie = await t.login("neu@example.com");

    const me = await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(200);
    expect(me.body).toMatchObject({ mustChangePassword: true });
    const blocked = await get(t.app, "/api/auth/sessions").set("Cookie", cookie).expect(403);
    expect(blocked.body).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });

    const changed = await post(t.app, "/api/auth/password")
      .set("Cookie", cookie)
      .send({ currentPassword: PASSWORD, newPassword: "mein-eigenes-passwort" })
      .expect(200);
    expect(changed.body).toMatchObject({ mustChangePassword: false });
    await get(t.app, "/api/auth/sessions").set("Cookie", cookie).expect(200);
  });

  it("changes the password and signs out all other browsers", async () => {
    await t.createUser({ email: "anna@example.com" });
    const here = await t.login("anna@example.com");
    const elsewhere = await t.login("anna@example.com");

    await post(t.app, "/api/auth/password")
      .set("Cookie", here)
      .send({ currentPassword: PASSWORD, newPassword: "mein-eigenes-passwort" })
      .expect(200);

    await get(t.app, "/api/auth/me").set("Cookie", here).expect(200);
    await get(t.app, "/api/auth/me").set("Cookie", elsewhere).expect(401);
    await post(t.app, "/api/auth/login")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(401);
    await t.login("anna@example.com", "mein-eigenes-passwort");
  });

  it("rejects a wrong current password, a short one and an unchanged one", async () => {
    await t.createUser({ email: "anna@example.com" });
    const cookie = await t.login("anna@example.com");

    const wrong = await post(t.app, "/api/auth/password")
      .set("Cookie", cookie)
      .send({ currentPassword: "falsches-passwort", newPassword: "mein-eigenes-passwort" })
      .expect(400);
    expect(wrong.body).toMatchObject({ code: "WRONG_PASSWORD" });

    await post(t.app, "/api/auth/password")
      .set("Cookie", cookie)
      .send({ currentPassword: PASSWORD, newPassword: "elf-zeichen" })
      .expect(400);

    const same = await post(t.app, "/api/auth/password")
      .set("Cookie", cookie)
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD })
      .expect(400);
    expect(same.body).toMatchObject({ code: "PASSWORD_UNCHANGED" });

    await post(t.app, "/api/auth/password")
      .send({ currentPassword: PASSWORD, newPassword: "mein-eigenes-passwort" })
      .expect(401);
  });
});

describe("CSRF protection", () => {
  it("rejects state-changing requests without the custom header", async () => {
    await t.createUser({ email: "anna@example.com" });
    const response = await request(t.app.getHttpServer())
      .post("/api/auth/login")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(403);
    expect(response.body).toMatchObject({ code: "CSRF_REJECTED" });
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("rejects requests from a foreign origin, accepts the own origin", async () => {
    await t.createUser({ email: "anna@example.com" });
    const cookie = await t.login("anna@example.com");

    const foreign = await post(t.app, "/api/auth/logout")
      .set("Cookie", cookie)
      .set("Host", "hakerl.example.com")
      .set("Origin", "https://evil.example.net")
      .expect(403);
    expect(foreign.body).toMatchObject({ code: "CSRF_REJECTED" });
    await get(t.app, "/api/auth/me").set("Cookie", cookie).expect(200);

    await post(t.app, "/api/auth/logout")
      .set("Cookie", cookie)
      .set("Host", "hakerl.example.com")
      .set("X-Forwarded-Proto", "https")
      .set("Origin", "https://hakerl.example.com")
      .expect(204);
  });

  it("accepts the browser's origin when a proxy forwards the original host", async () => {
    await t.createUser({ email: "anna@example.com" });
    // The dev server replaces Host with the API's address and sends X-Forwarded-Host.
    await post(t.app, "/api/auth/login")
      .set("Host", "127.0.0.1:3000")
      .set("X-Forwarded-Host", "localhost:5173")
      .set("Origin", "http://localhost:5173")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(200);
    await post(t.app, "/api/auth/login")
      .set("Host", "127.0.0.1:3000")
      .set("X-Forwarded-Host", "localhost:5173")
      .set("Origin", "http://evil.example.net")
      .send({ email: "anna@example.com", password: PASSWORD })
      .expect(403);
  });

  it("leaves reading requests alone", async () => {
    await get(t.app, "/api/health").set("Origin", "https://evil.example.net").expect(200);
  });
});

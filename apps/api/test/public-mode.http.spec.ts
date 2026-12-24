import {
  API_TOKEN_PREFIX,
  CSRF_HEADER,
  type RecoveryCodes,
  type TwoFactorSetup,
} from "@hakerl/shared";
import supertest, { type Response } from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { hashSessionToken, newSessionToken } from "../src/auth/session-cookie.js";
import { totpCode, totpStep } from "../src/auth/totp.js";
import { loadEnv } from "../src/config/env.js";
import { createTestApp, get, PASSWORD, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The public mode (PUBLIC_MODE=true, spec 4.8): the second factor is mandatory for
// everybody, cookies are only valid over HTTPS, and the limit of sign-in attempts is
// stricter. plan, phase 8: "Mit PUBLIC_MODE=true ist eine Anmeldung ohne zweiten
// Faktor nicht möglich."

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

let t: TestApp;
let memberId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  process.env["PUBLIC_MODE"] = "true";
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
  delete process.env["PUBLIC_MODE"];
});

const cookiesOf = (response: Response): string[] => {
  const header = response.headers["set-cookie"] as unknown;
  return Array.isArray(header) ? (header as string[]) : [];
};
const codeOf = (secret: string) => totpCode(secret, totpStep(new Date()));

describe("the public mode (I4)", () => {
  it("makes a sign-in without a second factor impossible", async () => {
    // Somebody without a second factor: the password gives a session that opens nothing
    // but the way to set one up.
    const cookie = await t.login("max@example.com");
    for (const path of [
      "/api/projects",
      "/api/my-day",
      "/api/views/counts",
      "/api/auth/sessions",
    ]) {
      const refused = await get(t.app, path).set("Cookie", cookie).expect(403);
      expect(refused.body).toMatchObject({ code: "TWO_FACTOR_SETUP_REQUIRED" });
    }
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", cookie).send({}).expect(200)
    ).body as TwoFactorSetup;
    const { recoveryCodes } = (
      await post(t.app, "/api/auth/two-factor/enable")
        .set("Cookie", cookie)
        .send({ code: codeOf(setup.secret) })
        .expect(200)
    ).body as RecoveryCodes;
    await get(t.app, "/api/projects").set("Cookie", cookie).expect(200);

    // From now on the password alone gives no session at all.
    const first = await post(t.app, "/api/auth/login")
      .send({ email: "max@example.com", password: PASSWORD })
      .expect(202);
    expect(cookiesOf(first).some((entry) => entry.startsWith("hakerl_session="))).toBe(false);
    const ticket = cookiesOf(first)[0]?.split(";")[0] ?? "";
    await get(t.app, "/api/projects").set("Cookie", ticket).expect(401);
    const done = await post(t.app, "/api/auth/login/second-factor")
      .set("Cookie", ticket)
      .send({ code: recoveryCodes[0] })
      .expect(200);
    expect(cookiesOf(done).some((entry) => entry.startsWith("hakerl_session="))).toBe(true);
  });

  it("keeps the second factor mandatory whatever the switch says", async () => {
    const admin = await t.login("admin@example.com");
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", admin).send({}).expect(200)
    ).body as TwoFactorSetup;
    await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", admin)
      .send({ code: codeOf(setup.secret) })
      .expect(200);
    const policy = await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: false })
      .expect(200);
    expect(policy.body).toEqual({ required: true, requiredBySetting: false, publicMode: true });
    await t.prisma.user.update({
      where: { id: (await t.prisma.user.findFirstOrThrow({ where: { role: "ADMIN" } })).id },
      data: { totpLastStep: null },
    });
    const kept = await post(t.app, "/api/auth/two-factor/disable")
      .set("Cookie", admin)
      .send({ password: PASSWORD, code: codeOf(setup.secret) })
      .expect(403);
    expect(kept.body).toMatchObject({ code: "TWO_FACTOR_REQUIRED" });
    expect(memberId).toBeTruthy();
  });

  it("sets cookies that are only valid over HTTPS", async () => {
    // The request comes over plain HTTP: the cookie is marked Secure all the same.
    const response = await post(t.app, "/api/auth/login")
      .send({ email: "max@example.com", password: PASSWORD })
      .expect(200);
    const [session] = cookiesOf(response);
    expect(session).toMatch(/^hakerl_session=/);
    expect(session).toMatch(/; Secure/);
    expect(session).toMatch(/HttpOnly/);
  });

  it("allows fewer sign-in attempts per minute and address", async () => {
    const attempt = () =>
      supertest(t.app.getHttpServer())
        .post("/api/auth/login")
        .set(CSRF_HEADER, "1")
        .set("X-Forwarded-For", "10.9.8.7")
        .send({ email: "niemand@example.com", password: "irgendein-passwort" });
    for (let count = 0; count < 5; count += 1) await attempt().expect(401);
    await attempt().expect(429);
    // The second step of a sign-in has the same limit, counted on its own.
    const second = () =>
      supertest(t.app.getHttpServer())
        .post("/api/auth/login/second-factor")
        .set(CSRF_HEADER, "1")
        .set("X-Forwarded-For", "10.9.8.7")
        .send({ code: "123456" });
    for (let count = 0; count < 5; count += 1) await second().expect(401);
    await second().expect(429);
  });

  it("lets an access token in over HTTPS only (F5)", async () => {
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    const token = await t.prisma.apiToken.create({
      data: {
        userId: memberId,
        name: "Skript",
        tokenHash: hashSessionToken(secret),
        hint: secret.slice(-4),
        readOnly: true,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const call = () =>
      supertest(t.app.getHttpServer())
        .get("/api/projects")
        .set("Authorization", `Bearer ${secret}`);
    const plain = await call().expect(403);
    expect(plain.body).toMatchObject({ code: "TOKEN_NEEDS_HTTPS" });
    // Over HTTPS (as the proxy in front says) the token gets further, and then meets the rule
    // of this mode: Max has no second factor yet.
    const https = await call().set("X-Forwarded-Proto", "https").expect(403);
    expect(https.body).toMatchObject({ code: "TWO_FACTOR_SETUP_REQUIRED" });
    const notes = await t.prisma.auditEvent.findMany({
      where: { kind: "API_TOKEN_REFUSED" },
      orderBy: { createdAt: "asc" },
    });
    expect(notes.map((note) => note.details)).toEqual([
      { tokenId: token.id, reason: "PLAIN_HTTP" },
      { tokenId: token.id, reason: "TWO_FACTOR_SETUP" },
    ]);
  });

  it("does not start without APP_SECRET: nobody could store a second factor", () => {
    const base = { DATABASE_URL: "postgresql://u:p@db:5432/hakerl" };
    expect(() => loadEnv({ ...base, PUBLIC_MODE: "true" })).toThrow(/APP_SECRET/);
    expect(loadEnv({ ...base, PUBLIC_MODE: "true", APP_SECRET }).PUBLIC_MODE).toBe(true);
    expect(loadEnv(base).PUBLIC_MODE).toBe(false);
    expect(() => loadEnv({ ...base, PUBLIC_MODE: "yes" })).toThrow();
  });
});

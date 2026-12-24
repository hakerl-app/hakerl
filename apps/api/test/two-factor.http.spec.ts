import type { AdminUser, RecoveryCodes, TwoFactorSetup, TwoFactorStatus } from "@hakerl/shared";
import type { Response } from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { totpCode, totpStep } from "../src/auth/totp.js";
import {
  createTestApp,
  del,
  get,
  PASSWORD,
  post,
  put,
  sessionCookie,
  type TestApp,
} from "./app.js";
import { resetDatabase } from "./database.js";

// Two-factor sign-in (I4, spec 4.8): a code of an authenticator app (TOTP) or a
// recovery code on top of the password; an admin can make it mandatory.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

let t: TestApp;
let admin: string;
let member: string;
let memberId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  await t.createUser({ email: "fremd@example.com", name: "Fremde Person" });
  admin = await t.login("admin@example.com");
  member = await t.login("max@example.com");
  // The rule of the installation starts as "voluntary", also in the memory of the server.
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .expect(200);
});

afterAll(async () => {
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .catch(() => undefined);
  await t.close();
  delete process.env["APP_SECRET"];
});

/** The code the authenticator app shows right now. */
const codeOf = (secret: string, shift = 0) => totpCode(secret, totpStep(new Date()) + shift);
/** As if half a minute had passed: the next code of the app counts as a new one. */
const later = (userId = memberId) =>
  t.prisma.user.update({ where: { id: userId }, data: { totpLastStep: null } });
/** Sets up and switches on a second factor for the user of this cookie. */
async function enroll(cookie: string, userId = memberId) {
  const setup = (
    await post(t.app, "/api/auth/two-factor/setup").set("Cookie", cookie).send({}).expect(200)
  ).body as TwoFactorSetup;
  const enabled = (
    await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", cookie)
      .send({ code: codeOf(setup.secret) })
      .expect(200)
  ).body as RecoveryCodes;
  await later(userId);
  return { secret: setup.secret, recoveryCodes: enabled.recoveryCodes };
}
const status = async (cookie: string) =>
  (await get(t.app, "/api/auth/two-factor").set("Cookie", cookie).expect(200))
    .body as TwoFactorStatus;
const cookiesOf = (response: Response): string[] => {
  const header = response.headers["set-cookie"] as unknown;
  return Array.isArray(header) ? (header as string[]) : [];
};
/** The first step of a sign-in; returns the ticket cookie for the second one. */
async function password(email: string): Promise<string> {
  const response = await post(t.app, "/api/auth/login")
    .send({ email, password: PASSWORD })
    .expect(202);
  expect(response.body).toEqual({ next: "SECOND_FACTOR" });
  const ticket = cookiesOf(response).find((cookie) => cookie.startsWith("hakerl_login="));
  expect(ticket).toBeDefined();
  return ticket?.split(";")[0] ?? "";
}
const second = (ticket: string, code: string) =>
  post(t.app, "/api/auth/login/second-factor").set("Cookie", ticket).send({ code });

describe("setting up a second factor (I4)", () => {
  const begin = async (cookie: string, body: object = {}) =>
    (await post(t.app, "/api/auth/two-factor/setup").set("Cookie", cookie).send(body).expect(200))
      .body as TwoFactorSetup;

  it("goes on with the same secret after a reload, in this session only and not for ever", async () => {
    const first = await begin(member);
    expect(await begin(member)).toEqual(first);
    // Another browser of the same person, and another person, never see it.
    const elsewhere = await t.login("max@example.com");
    const other = await begin(elsewhere);
    expect(other.secret).not.toBe(first.secret);
    expect((await begin(await t.login("fremd@example.com"))).secret).not.toBe(other.secret);

    // After half an hour the setup starts anew.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 60_000 });
    try {
      expect((await begin(elsewhere)).secret).not.toBe(other.secret);
    } finally {
      vi.useRealTimers();
    }

    // A second factor in use is replaced by a new secret every time.
    const { secret } = await enroll(member);
    const moved = await begin(member, { password: PASSWORD });
    expect(moved.secret).not.toBe(secret);
    expect((await begin(member, { password: PASSWORD })).secret).not.toBe(moved.secret);
  });

  it("starts without one, and counts only a secret that a first code has proved", async () => {
    expect(await status(member)).toEqual({
      enabled: false,
      required: false,
      available: true,
      recoveryCodesLeft: 0,
    });
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", member).send({}).expect(200)
    ).body as TwoFactorSetup;
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.uri).toBe(
      `otpauth://totp/Hakerl:max%40example.com?secret=${setup.secret}&issuer=Hakerl&algorithm=SHA1&digits=6&period=30`,
    );
    // Not on yet: the sign-in still needs the password only.
    expect((await status(member)).enabled).toBe(false);
    await t.login("max@example.com");

    const wrong = await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", member)
      .send({ code: "000000" === codeOf(setup.secret) ? "111111" : "000000" })
      .expect(400);
    expect(wrong.body).toMatchObject({ code: "INVALID_CODE" });
    expect((await status(member)).enabled).toBe(false);

    const enabled = (
      await post(t.app, "/api/auth/two-factor/enable")
        .set("Cookie", member)
        .send({ code: codeOf(setup.secret) })
        .expect(200)
    ).body as RecoveryCodes;
    expect(enabled.recoveryCodes).toHaveLength(10);
    expect(new Set(enabled.recoveryCodes).size).toBe(10);
    for (const code of enabled.recoveryCodes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(await status(member)).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
  });

  it("stores the secret encrypted and the recovery codes as hashes", async () => {
    const { secret, recoveryCodes } = await enroll(member);
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: memberId } });
    expect(row.totpSecretSealed).toMatch(/^v1\./);
    expect(row.totpSecretSealed).not.toContain(secret);
    expect(row.totpPendingSealed).toBeNull();
    const stored = JSON.stringify(await t.prisma.recoveryCode.findMany());
    for (const code of recoveryCodes) expect(stored).not.toContain(code.replace("-", ""));
    // No answer of the API gives the secret out again.
    const me = await get(t.app, "/api/auth/me").set("Cookie", member).expect(200);
    const users = await get(t.app, "/api/users").set("Cookie", admin).expect(200);
    expect(JSON.stringify([me.body, users.body, await status(member)])).not.toContain(secret);
    expect((users.body as AdminUser[]).map((user) => [user.email, user.twoFactor])).toEqual(
      expect.arrayContaining([
        ["max@example.com", true],
        ["admin@example.com", false],
      ]),
    );
  });

  it("signs out the other browsers of the user: they came in without the second factor", async () => {
    const other = await t.login("max@example.com");
    await enroll(member);
    await get(t.app, "/api/auth/me").set("Cookie", other).expect(401);
    await get(t.app, "/api/auth/me").set("Cookie", member).expect(200);
  });

  it("needs the password to replace a second factor that is in use", async () => {
    const first = await enroll(member);
    await post(t.app, "/api/auth/two-factor/setup").set("Cookie", member).send({}).expect(400);
    const refused = await post(t.app, "/api/auth/two-factor/setup")
      .set("Cookie", member)
      .send({ password: "ein-falsches-passwort" })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "WRONG_PASSWORD" });
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup")
        .set("Cookie", member)
        .send({ password: PASSWORD })
        .expect(200)
    ).body as TwoFactorSetup;
    expect(setup.secret).not.toBe(first.secret);
    // Until the new secret is proved, the old one is the one that counts.
    const ticket = await password("max@example.com");
    await second(ticket, codeOf(setup.secret)).expect(401);
    await second(ticket, codeOf(first.secret)).expect(200);
    await later();
    const replaced = (
      await post(t.app, "/api/auth/two-factor/enable")
        .set("Cookie", member)
        .send({ code: codeOf(setup.secret) })
        .expect(200)
    ).body as RecoveryCodes;
    await later();
    // Now the new one counts, and the old recovery codes are gone with the old secret.
    const again = await password("max@example.com");
    await second(again, codeOf(first.secret)).expect(401);
    await second(again, first.recoveryCodes[0] ?? "").expect(401);
    await second(again, replaced.recoveryCodes[0] ?? "").expect(200);
  });

  it("gives new recovery codes for the password; the old ones stop working", async () => {
    const { recoveryCodes } = await enroll(member);
    await post(t.app, "/api/auth/two-factor/recovery-codes")
      .set("Cookie", member)
      .send({ password: "ein-falsches-passwort" })
      .expect(400);
    const fresh = (
      await post(t.app, "/api/auth/two-factor/recovery-codes")
        .set("Cookie", member)
        .send({ password: PASSWORD })
        .expect(200)
    ).body as RecoveryCodes;
    expect(fresh.recoveryCodes).toHaveLength(10);
    const ticket = await password("max@example.com");
    await second(ticket, recoveryCodes[0] ?? "").expect(401);
    await second(ticket, fresh.recoveryCodes[0] ?? "").expect(200);
    // Somebody without a second factor has no codes to renew.
    const none = await post(t.app, "/api/auth/two-factor/recovery-codes")
      .set("Cookie", admin)
      .send({ password: PASSWORD })
      .expect(409);
    expect(none.body).toMatchObject({ code: "TWO_FACTOR_NOT_SET_UP" });
  });

  it("is switched off with password and code, where it is voluntary", async () => {
    const { secret } = await enroll(member);
    const disable = (body: object) =>
      post(t.app, "/api/auth/two-factor/disable").set("Cookie", member).send(body);
    expect(
      (await disable({ password: "ein-falsches-passwort", code: codeOf(secret) }).expect(400)).body,
    ).toMatchObject({ code: "WRONG_PASSWORD" });
    expect(
      (await disable({ password: PASSWORD, code: "12345" + "6" }).expect(400)).body,
    ).toMatchObject({
      code: "INVALID_CODE",
    });
    await later();
    await disable({ password: PASSWORD, code: codeOf(secret) }).expect(204);
    expect(await status(member)).toMatchObject({ enabled: false, recoveryCodesLeft: 0 });
    // The password is enough again.
    await t.login("max@example.com");
    expect((await disable({ password: PASSWORD, code: "123456" }).expect(409)).body).toMatchObject({
      code: "TWO_FACTOR_NOT_SET_UP",
    });
  });

  it("needs a sign-in and sound input", async () => {
    await get(t.app, "/api/auth/two-factor").expect(401);
    await post(t.app, "/api/auth/two-factor/setup").send({}).expect(401);
    await post(t.app, "/api/auth/two-factor/enable").send({ code: "123456" }).expect(401);
    await post(t.app, "/api/auth/two-factor/enable").set("Cookie", member).send({}).expect(400);
    await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", member)
      .send({ code: "123456", secret: "ABC" })
      .expect(400);
    // Nothing was set up: there is nothing a code could prove.
    const nothing = await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", member)
      .send({ code: "123456" })
      .expect(409);
    expect(nothing.body).toMatchObject({ code: "TWO_FACTOR_NOT_SET_UP" });
  });
});

describe("signing in with a second factor (I4)", () => {
  it("opens nothing with the password alone; the session comes with the code", async () => {
    const { secret } = await enroll(member);
    const response = await post(t.app, "/api/auth/login")
      .send({ email: "max@example.com", password: PASSWORD })
      .expect(202);
    expect(response.body).toEqual({ next: "SECOND_FACTOR" });
    const cookies = cookiesOf(response);
    // One cookie, for the sign-in only, unreadable for scripts: no session.
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^hakerl_login=[\w-]{20,}; /);
    expect(cookies[0]).toMatch(/Path=\/api\/auth\/login/);
    expect(cookies[0]).toMatch(/HttpOnly/);
    expect(cookies[0]).toMatch(/SameSite=Lax/);
    const ticket = cookies[0]?.split(";")[0] ?? "";
    // The ticket is no session, under either name.
    await get(t.app, "/api/auth/me").set("Cookie", ticket).expect(401);
    await get(t.app, "/api/auth/me")
      .set("Cookie", ticket.replace("hakerl_login=", "hakerl_session="))
      .expect(401);

    const done = await second(ticket, codeOf(secret)).expect(200);
    expect(done.body).toMatchObject({ email: "max@example.com", name: "Max Steiner" });
    const session = sessionCookie(done);
    await get(t.app, "/api/auth/me").set("Cookie", session).expect(200);
    // The ticket has done its work: it opens no second session.
    await later();
    expect((await second(ticket, codeOf(secret)).expect(401)).body).toMatchObject({
      code: "LOGIN_EXPIRED",
    });
  });

  it("takes no code twice", async () => {
    const { secret } = await enroll(member);
    const code = codeOf(secret);
    await second(await password("max@example.com"), code).expect(200);
    // Somebody who watched the code being typed cannot use it for a sign-in of their own.
    const again = await second(await password("max@example.com"), code).expect(401);
    expect(again.body).toMatchObject({ code: "INVALID_CODE" });
    // The code of the next half minute is a new one.
    await second(await password("max@example.com"), codeOf(secret, 1)).expect(200);
  });

  it("takes a recovery code in place of the code of the app, once", async () => {
    const { recoveryCodes } = await enroll(member);
    const [first = "", next = ""] = recoveryCodes;
    // As people type it: upper case, a blank for the hyphen.
    await second(await password("max@example.com"), first.toUpperCase().replace("-", " ")).expect(
      200,
    );
    expect((await status(member)).recoveryCodesLeft).toBe(9);
    await second(await password("max@example.com"), first).expect(401);
    await second(await password("max@example.com"), next).expect(200);
    expect((await status(member)).recoveryCodesLeft).toBe(8);
  });

  it("counts a wrong code like a wrong password: the fifth one locks the account", async () => {
    const { secret } = await enroll(member);
    const ticket = await password("max@example.com");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (await second(ticket, "000000" === codeOf(secret) ? "111111" : "000000").expect(401)).body,
      ).toMatchObject({ code: "INVALID_CODE" });
    }
    // Locked: neither the right code nor the right password helps now.
    expect((await second(ticket, codeOf(secret)).expect(429)).body).toMatchObject({
      code: "ACCOUNT_LOCKED",
    });
    await post(t.app, "/api/auth/login")
      .send({ email: "max@example.com", password: PASSWORD })
      .expect(429);
  });

  it("starts anew when the ticket is missing, unknown or too old", async () => {
    const { secret } = await enroll(member);
    const expired = (response: Response) => {
      expect(response.body).toMatchObject({ code: "LOGIN_EXPIRED" });
    };
    expired(
      await post(t.app, "/api/auth/login/second-factor")
        .send({ code: codeOf(secret) })
        .expect(401),
    );
    expired(await second("hakerl_login=" + "x".repeat(43), codeOf(secret)).expect(401));
    // A session cookie is no ticket.
    expired(
      await second(member.replace("hakerl_session=", "hakerl_login="), codeOf(secret)).expect(401),
    );
    const ticket = await password("max@example.com");
    await t.prisma.loginTicket.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expired(await second(ticket, codeOf(secret)).expect(401));
    // Old tickets are cleared away with the next sign-in.
    await password("max@example.com");
    expect(await t.prisma.loginTicket.count()).toBe(1);
  });

  it("gives the same answers as before to a wrong password and a blocked account", async () => {
    await enroll(member);
    const wrong = await post(t.app, "/api/auth/login")
      .send({ email: "max@example.com", password: "ein-falsches-passwort" })
      .expect(401);
    expect(wrong.body).toMatchObject({ code: "INVALID_CREDENTIALS" });
    expect(cookiesOf(wrong)).toEqual([]);
    const ticket = await password("max@example.com");
    await t.prisma.user.update({ where: { id: memberId }, data: { disabledAt: new Date() } });
    expect((await second(ticket, "123456").expect(403)).body).toMatchObject({
      code: "ACCOUNT_DISABLED",
    });
  });
});

describe("a second factor for everybody (I4)", () => {
  const policy = (cookie: string, twoFactorRequired: boolean) =>
    put(t.app, "/api/auth/policy").set("Cookie", cookie).send({ twoFactorRequired });

  it("is decided by an admin", async () => {
    expect((await get(t.app, "/api/auth/policy").set("Cookie", member).expect(200)).body).toEqual({
      required: false,
      requiredBySetting: false,
      publicMode: false,
    });
    await policy(member, true).expect(403);
    await put(t.app, "/api/auth/policy").send({ twoFactorRequired: true }).expect(401);
    await put(t.app, "/api/auth/policy").set("Cookie", admin).send({}).expect(400);
    expect((await policy(admin, true).expect(200)).body).toEqual({
      required: true,
      requiredBySetting: true,
      publicMode: false,
    });
    expect((await status(member)).required).toBe(true);
    await policy(admin, false).expect(200);
  });

  it("leaves a session without a second factor nothing but setting one up", async () => {
    await policy(admin, true).expect(200);
    try {
      // Signing in with the password still gives a session, but one that opens nothing.
      const fresh = await t.login("max@example.com");
      for (const cookie of [member, fresh, admin]) {
        const refused = await get(t.app, "/api/projects").set("Cookie", cookie).expect(403);
        expect(refused.body).toMatchObject({ code: "TWO_FACTOR_SETUP_REQUIRED" });
      }
      await get(t.app, "/api/auth/sessions").set("Cookie", fresh).expect(403);
      await post(t.app, "/api/projects")
        .set("Cookie", fresh)
        .send({ name: "Heimlich", visibility: "PRIVATE" })
        .expect(403);
      // What stays: the own account, the rule, signing out, and the setup itself.
      await get(t.app, "/api/auth/me").set("Cookie", fresh).expect(200);
      await get(t.app, "/api/auth/policy").set("Cookie", fresh).expect(200);
      expect(await status(fresh)).toMatchObject({ enabled: false, required: true });
      const { secret } = await enroll(fresh);
      // With the second factor in place the same session works.
      await get(t.app, "/api/projects").set("Cookie", fresh).expect(200);
      // It cannot be switched off while it is mandatory.
      const kept = await post(t.app, "/api/auth/two-factor/disable")
        .set("Cookie", fresh)
        .send({ password: PASSWORD, code: codeOf(secret) })
        .expect(403);
      expect(kept.body).toMatchObject({ code: "TWO_FACTOR_REQUIRED" });
      // The admin who made the rule is bound by it too, and can still take it back.
      await policy(admin, false).expect(200);
      await get(t.app, "/api/projects").set("Cookie", admin).expect(200);
    } finally {
      await policy(admin, false);
    }
  });

  it("lets an admin take the second factor off an account whose owner is locked out", async () => {
    await enroll(member);
    await del(t.app, `/api/users/${memberId}/two-factor`).set("Cookie", member).expect(403);
    await del(t.app, `/api/users/${memberId}/two-factor`).expect(401);
    await del(t.app, "/api/users/018f0000-0000-7000-8000-00000000dead/two-factor")
      .set("Cookie", admin)
      .expect(404);
    await del(t.app, `/api/users/${memberId}/two-factor`).set("Cookie", admin).expect(204);
    // Signed out everywhere; the password alone gives a session again.
    await get(t.app, "/api/auth/me").set("Cookie", member).expect(401);
    const fresh = await t.login("max@example.com");
    expect(await status(fresh)).toMatchObject({ enabled: false, recoveryCodesLeft: 0 });
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: memberId } });
    expect(row).toMatchObject({ totpSecretSealed: null, totpEnabledAt: null, totpLastStep: null });
  });
});

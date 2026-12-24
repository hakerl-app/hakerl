import type {
  AuthOptions,
  CurrentUser,
  MicrosoftLink,
  MicrosoftLoginInfo,
  SignInEntry,
  TwoFactorSetup,
} from "@hakerl/shared";
import type { Response } from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { totpCode, totpStep } from "../src/auth/totp.js";
import { createTestApp, del, get, patch, post, put, sessionCookie, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";
import { FakeMicrosoft } from "./fake-microsoft.js";

// Signing in with a Microsoft account (F2, spec 4.21): the settings for admins, the
// way to Microsoft and back, finding the account (first by address, then by its id), and every
// rule after the password (lock, block, second factor, temporary password). A stand-in on
// 127.0.0.1 plays Microsoft; no test calls Microsoft.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const TENANT = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const CLIENT = "0b9e8d7c-6b5a-4f3e-9d2c-1b0a9f8e7d6c";
const SECRET = "geheimer~Clientschluessel.0123456789abcd";
const PUBLIC_URL = "https://hakerl.example.at";
const CALLBACK = `${PUBLIC_URL}/api/auth/microsoft/callback`;

const microsoft = new FakeMicrosoft();
let t: TestApp;
let admin: string;
let member: string;
let annaId: string;
let maxId: string;

beforeAll(async () => {
  await microsoft.start();
  process.env["APP_SECRET"] = APP_SECRET;
  process.env["MICROSOFT_LOGIN_URL"] = microsoft.url;
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  microsoft.reset();
  microsoft.clientSecret = SECRET;
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" })).id;
  maxId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  admin = await t.login("anna@example.com");
  member = await t.login("max@example.com");
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await t.close();
  await microsoft.stop();
  delete process.env["APP_SECRET"];
  delete process.env["MICROSOFT_LOGIN_URL"];
});

const info = async () =>
  (await get(t.app, "/api/system/microsoft").set("Cookie", admin).expect(200))
    .body as MicrosoftLoginInfo;
const options = async () => (await get(t.app, "/api/auth/options").expect(200)).body as AuthOptions;
const settings = (body: object, cookie = admin) =>
  put(t.app, "/api/system/microsoft").set("Cookie", cookie).send(body);

/** The address of the app and the sign-in with Microsoft, switched on. */
async function setUp(): Promise<void> {
  await put(t.app, "/api/system/app")
    .set("Cookie", admin)
    .send({ publicUrl: PUBLIC_URL })
    .expect(200);
  await settings({
    enabled: true,
    tenantId: TENANT,
    clientId: CLIENT,
    clientSecret: SECRET,
  }).expect(200);
}

const cookiesOf = (response: Response): string[] => {
  const header = response.headers["set-cookie"] as unknown;
  return Array.isArray(header) ? (header as string[]) : [];
};
const cookie = (response: Response, name: string): string | undefined =>
  cookiesOf(response)
    .find((value) => value.startsWith(`${name}=`) && !value.startsWith(`${name}=;`))
    ?.split(";")[0];

/** A fresh client address per request, below the rate limit of the sign-in. */
let counter = 0;
const address = () => `10.77.${Math.floor(++counter / 250) % 250}.${(counter % 250) + 1}`;

interface Started {
  readonly location: URL;
  readonly flow: string;
}

/** The start: where Hakerl sends the browser, and the cookie it sets for the way back. */
async function start(from?: string): Promise<Started> {
  const response = await get(
    t.app,
    `/api/auth/microsoft/start${from === undefined ? "" : `?from=${encodeURIComponent(from)}`}`,
  )
    .set("X-Forwarded-For", address())
    .expect(302);
  const flow = cookie(response, "hakerl_microsoft");
  expect(flow).toBeDefined();
  return { location: new URL(String(response.headers["location"])), flow: flow ?? "" };
}

/** The way back from Microsoft to the callback, with the cookie of the start. */
function callback(back: URL, flow: string | null) {
  const request = get(t.app, `/api/auth/microsoft/callback${back.search}`).set(
    "X-Forwarded-For",
    address(),
  );
  return flow === null ? request.expect(302) : request.set("Cookie", flow).expect(302);
}

/** A whole sign-in as the given Microsoft account: start, Microsoft, callback. */
async function signIn(
  account: { oid: string; email?: string; preferredUsername?: string; tid?: string },
  from?: string,
): Promise<Response> {
  microsoft.account = account;
  const started = await start(from);
  const back = await microsoft.authorize(started.location.href);
  return callback(back, started.flow);
}

const outcome = (response: Response): URL =>
  new URL(String(response.headers["location"]), PUBLIC_URL);

const me = async (session: string) =>
  (await get(t.app, "/api/auth/me").set("Cookie", session).expect(200)).body as CurrentUser;

describe("Einstellungen → System: Anmeldung mit Microsoft (F2)", () => {
  it("starts empty, and the login page offers nothing", async () => {
    expect(await info()).toEqual({
      enabled: false,
      tenantId: null,
      clientId: null,
      hasSecret: false,
      secretHint: null,
      redirectUri: null,
    });
    expect(await options()).toMatchObject({ microsoft: false });
  });

  it("needs the address of the app and a client secret to switch on", async () => {
    const body = { enabled: true, tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET };
    const noUrl = await settings(body).expect(409);
    expect(noUrl.body).toMatchObject({ code: "MICROSOFT_NEEDS_PUBLIC_URL" });
    await put(t.app, "/api/system/app")
      .set("Cookie", admin)
      .send({ publicUrl: PUBLIC_URL })
      .expect(200);
    const noSecret = await settings({ enabled: true, tenantId: TENANT, clientId: CLIENT }).expect(
      400,
    );
    expect(noSecret.body).toMatchObject({ code: "MICROSOFT_SECRET_REQUIRED" });

    const saved = (await settings(body).expect(200)).body as MicrosoftLoginInfo;
    expect(saved).toEqual({
      enabled: true,
      tenantId: TENANT,
      clientId: CLIENT,
      hasSecret: true,
      secretHint: SECRET.slice(-4),
      redirectUri: CALLBACK,
    });
    expect(await options()).toMatchObject({ microsoft: true });
  });

  it("stores the secret sealed and never names it", async () => {
    await setUp();
    const row = await t.prisma.systemSetting.findUniqueOrThrow({
      where: { key: "microsoft-login" },
    });
    expect(JSON.stringify(row.value)).not.toContain(SECRET);
    expect(JSON.stringify(row.value)).toMatch(/"secretSealed":"v1\./);
    const response = await get(t.app, "/api/system/microsoft").set("Cookie", admin).expect(200);
    expect(JSON.stringify(response.body)).not.toContain(SECRET);
  });

  it("keeps the secret for the same app and asks for it again for another one", async () => {
    await setUp();
    const kept = (
      await settings({ enabled: false, tenantId: TENANT, clientId: CLIENT }).expect(200)
    ).body as MicrosoftLoginInfo;
    expect(kept).toMatchObject({ enabled: false, hasSecret: true });
    expect(await options()).toMatchObject({ microsoft: false });
    const other = await settings({
      enabled: false,
      tenantId: "11111111-2222-4333-8444-555555555555",
      clientId: CLIENT,
    }).expect(400);
    expect(other.body).toMatchObject({ code: "MICROSOFT_SECRET_REQUIRED" });
  });

  it("takes directory and app only as GUIDs, in lower case", async () => {
    await put(t.app, "/api/system/app")
      .set("Cookie", admin)
      .send({ publicUrl: PUBLIC_URL })
      .expect(200);
    for (const tenantId of ["firma.onmicrosoft.com", "common", ""]) {
      const response = await settings({ enabled: false, tenantId, clientId: CLIENT }).expect(400);
      expect(JSON.stringify(response.body)).toContain("tenantId");
    }
    const saved = (
      await settings({
        enabled: false,
        tenantId: TENANT.toUpperCase(),
        clientId: CLIENT,
        clientSecret: SECRET,
      }).expect(200)
    ).body as MicrosoftLoginInfo;
    expect(saved.tenantId).toBe(TENANT);
  });

  describe("checking the connection (I12)", () => {
    const check = (cookie = admin) =>
      post(t.app, "/api/system/microsoft/check").set("Cookie", cookie);
    const store = (body: object = {}) =>
      settings({
        enabled: false,
        tenantId: TENANT,
        clientId: CLIENT,
        clientSecret: SECRET,
        ...body,
      }).expect(200);

    it("finds directory, app and secret in order, before the sign-in is switched on", async () => {
      await store();
      expect((await check().expect(200)).body).toEqual({ state: "OK", code: null });
      expect(microsoft.tokenRequests.map((body) => body.get("grant_type"))).toEqual([
        "client_credentials",
      ]);
      expect(await options()).toMatchObject({ microsoft: false });
    });

    it("names what is wrong, never with the secret or the text of Microsoft", async () => {
      await store();
      microsoft.unknownTenant = TENANT;
      expect((await check().expect(200)).body).toEqual({ state: "UNKNOWN_DIRECTORY", code: null });
      microsoft.unknownTenant = null;
      for (const [error, state] of [
        [700016, "UNKNOWN_APP"],
        [7000112, "APP_DISABLED"],
        [7000222, "SECRET_EXPIRED"],
        [53003, "REFUSED"],
      ] as const) {
        microsoft.appError = error;
        expect((await check().expect(200)).body).toEqual({ state, code: `AADSTS${String(error)}` });
      }
      const entries = await t.prisma.auditEvent.findMany({ where: { kind: "CONNECTION_CHECKED" } });
      expect(entries).toHaveLength(5);
      expect(entries[0]?.details).toEqual({ area: "microsoft", ok: false });
      // The sixth check within a minute is one too many.
      expect((await check().expect(429)).body).toMatchObject({ code: "CHECK_RATE_LIMITED" });
    });

    it("tells a wrong secret from a Microsoft that cannot be reached", async () => {
      await store({ clientSecret: "falsches-Geheimnis-0123" });
      const wrong = await check().expect(200);
      expect(wrong.body).toEqual({ state: "SECRET_INVALID", code: "AADSTS7000215" });
      await microsoft.stop();
      try {
        expect((await check().expect(200)).body).toEqual({ state: "UNAVAILABLE", code: null });
      } finally {
        await microsoft.restart();
      }
    });

    it("needs the settings, and is for admins only", async () => {
      expect((await check().expect(409)).body).toMatchObject({ code: "MICROSOFT_NOT_SET_UP" });
      await check(member).expect(403);
      await post(t.app, "/api/system/microsoft/check").expect(401);
    });
  });

  it("forgets everything on removal, and writes the audit log", async () => {
    await setUp();
    expect(
      (await del(t.app, "/api/system/microsoft").set("Cookie", admin).expect(200)).body,
    ).toEqual(expect.objectContaining({ enabled: false, tenantId: null, hasSecret: false }));
    expect(await options()).toMatchObject({ microsoft: false });
    const entries = await t.prisma.auditEvent.findMany({
      where: { kind: "SYSTEM_SETTINGS" },
      orderBy: { createdAt: "asc" },
    });
    expect(entries.map((entry) => entry.details)).toEqual([
      { area: "app" },
      { area: "microsoft", enabled: true, secret: true },
      { area: "microsoft", removed: true },
    ]);
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it("is for admins only, never with a token", async () => {
    await settings({ enabled: false, tenantId: TENANT, clientId: CLIENT }, member).expect(403);
    await get(t.app, "/api/system/microsoft").set("Cookie", member).expect(403);
    await del(t.app, "/api/system/microsoft").set("Cookie", member).expect(403);
    await get(t.app, "/api/system/microsoft").expect(401);
    await put(t.app, "/api/system/microsoft")
      .send({ enabled: false, tenantId: TENANT, clientId: CLIENT })
      .expect(401);
    const token = (
      await post(t.app, "/api/auth/tokens")
        .set("Cookie", admin)
        .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort" })
        .expect(201)
    ).body as { token: string };
    await get(t.app, "/api/system/microsoft")
      .set("Authorization", `Bearer ${token.token}`)
      .expect(403);
  });
});

describe("signing in with Microsoft (F2)", () => {
  it("sends the browser to the directory with PKCE, state and nonce", async () => {
    await setUp();
    const { location, flow } = await start("/projects");
    expect(location.origin + location.pathname).toBe(
      `${microsoft.url}/${TENANT}/oauth2/v2.0/authorize`,
    );
    const query = Object.fromEntries(location.searchParams);
    expect(query).toMatchObject({
      client_id: CLIENT,
      redirect_uri: CALLBACK,
      response_type: "code",
      response_mode: "query",
      scope: "openid profile email",
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    expect(query["code_challenge"]).toMatch(/^[\w-]{43}$/);
    expect(query["state"]).toBeTruthy();
    expect(query["nonce"]).toBeTruthy();
    // The cookie holds state, nonce, key and page only sealed, and only for the way back.
    expect(flow).not.toContain(query["state"] ?? "-");
    expect(location.href).not.toContain("projects");
  });

  it("connects by the address the first time, then by the fixed id", async () => {
    await setUp();
    const first = await signIn({ oid: "oid-max", email: "Max@Example.com" }, "/projects/abc");
    expect(outcome(first).pathname).toBe("/projects/abc");
    const session = sessionCookie(first);
    expect((await me(session)).email).toBe("max@example.com");
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } });
    expect(row).toMatchObject({ microsoftOid: "oid-max", microsoftName: "max@example.com" });
    expect(row.microsoftLinkedAt).toBeInstanceOf(Date);

    // Microsoft names another address now: the id decides, and the name follows.
    const second = await signIn({ oid: "oid-max", email: "m.steiner@example.com" });
    expect(outcome(second).pathname).toBe("/");
    expect((await me(sessionCookie(second))).id).toBe(maxId);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).microsoftName).toBe(
      "m.steiner@example.com",
    );

    const link = (await get(t.app, "/api/auth/microsoft").set("Cookie", session).expect(200))
      .body as MicrosoftLink;
    expect(link).toEqual({ name: "m.steiner@example.com", linkedAt: expect.any(String) });
  });

  it("uses preferred_username when Microsoft names no email", async () => {
    await setUp();
    const response = await signIn({ oid: "oid-max", preferredUsername: "max@example.com" });
    expect((await me(sessionCookie(response))).id).toBe(maxId);
  });

  it("writes the sign-in and the connection into the audit log", async () => {
    await setUp();
    const response = await signIn({ oid: "oid-max", email: "max@example.com" });
    const session = sessionCookie(response);
    const kinds = await t.prisma.auditEvent.findMany({
      where: { targetUserId: maxId, kind: { in: ["LOGIN_SUCCEEDED", "MICROSOFT_LINKED"] } },
      orderBy: { createdAt: "asc" },
    });
    expect(kinds.map((entry) => [entry.kind, entry.details])).toEqual([
      ["LOGIN_SUCCEEDED", { secondFactor: false }],
      ["LOGIN_SUCCEEDED", { secondFactor: false, method: "MICROSOFT" }],
      ["MICROSOFT_LINKED", null],
    ]);
    const signIns = (await get(t.app, "/api/auth/sign-ins").set("Cookie", session).expect(200))
      .body as SignInEntry[];
    expect(signIns.map((entry) => entry.method)).toEqual(["MICROSOFT", "PASSWORD"]);
  });

  it("creates no account for an unknown address", async () => {
    await setUp();
    const before = await t.prisma.user.count();
    const response = await signIn({ oid: "oid-new", email: "neu@example.com" });
    expect(outcome(response).pathname).toBe("/login");
    expect(outcome(response).searchParams.get("microsoft")).toBe("MICROSOFT_NO_ACCOUNT");
    expect(cookie(response, "hakerl_session")).toBeUndefined();
    expect(await t.prisma.user.count()).toBe(before);
    const failed = await t.prisma.auditEvent.findFirstOrThrow({ where: { kind: "LOGIN_FAILED" } });
    expect(failed).toMatchObject({
      targetUserId: null,
      details: { reason: "MICROSOFT_NO_ACCOUNT", method: "MICROSOFT" },
    });
    expect(JSON.stringify(failed)).not.toContain("neu@example.com");
  });

  it("never moves a connected account to another Microsoft account by its address", async () => {
    await setUp();
    await signIn({ oid: "oid-max", email: "max@example.com" });
    const response = await signIn({ oid: "oid-other", email: "max@example.com" }, "/inbox");
    expect(Object.fromEntries(outcome(response).searchParams)).toEqual({
      microsoft: "MICROSOFT_OTHER_ACCOUNT",
      from: "/inbox",
    });
    expect(cookie(response, "hakerl_session")).toBeUndefined();
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).microsoftOid).toBe(
      "oid-max",
    );
  });

  it("refuses an answer that does not check out", async () => {
    await setUp();
    const cases: [string, () => void][] = [
      ["audience", () => (microsoft.tweaks = { aud: "11111111-2222-4333-8444-555555555555" })],
      ["issuer", () => (microsoft.tweaks = { iss: `${microsoft.url}/common/v2.0` })],
      ["nonce", () => (microsoft.tweaks = { nonce: "fremd" })],
      ["secret", () => (microsoft.clientSecret = "ein anderer")],
    ];
    for (const [, tweak] of cases) {
      microsoft.account = { oid: "oid-max", email: "max@example.com" };
      const started = await start();
      const back = await microsoft.authorize(started.location.href);
      tweak();
      const response = await callback(back, started.flow);
      expect(outcome(response).searchParams.get("microsoft")).toBe("MICROSOFT_FAILED");
      expect(cookie(response, "hakerl_session")).toBeUndefined();
      microsoft.clientSecret = SECRET;
    }
    // Another directory: the tenant id of the token decides.
    const other = await signIn({
      oid: "oid-max",
      email: "max@example.com",
      tid: "11111111-2222-4333-8444-555555555555",
    });
    expect(outcome(other).searchParams.get("microsoft")).toBe("MICROSOFT_FAILED");
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).microsoftOid).toBe(
      null,
    );
  });

  it("refuses a wrong state, a missing or old cookie, and a cancelled sign-in", async () => {
    await setUp();
    microsoft.account = { oid: "oid-max", email: "max@example.com" };
    const started = await start();
    const back = await microsoft.authorize(started.location.href);
    const wrongState = new URL(back);
    wrongState.searchParams.set("state", "fremd");
    expect(outcome(await callback(wrongState, started.flow)).searchParams.get("microsoft")).toBe(
      "MICROSOFT_FAILED",
    );

    const again = await start();
    const back2 = await microsoft.authorize(again.location.href);
    expect(outcome(await callback(back2, null)).searchParams.get("microsoft")).toBe(
      "LOGIN_EXPIRED",
    );
    expect(
      outcome(await callback(back2, "hakerl_microsoft=v1.nicht.echt.lesbar")).searchParams.get(
        "microsoft",
      ),
    ).toBe("LOGIN_EXPIRED");

    const late = await start("/inbox");
    const back3 = await microsoft.authorize(late.location.href);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60 * 1000);
    const tooLate = outcome(await callback(back3, late.flow));
    vi.restoreAllMocks();
    expect(Object.fromEntries(tooLate.searchParams)).toEqual({
      microsoft: "LOGIN_EXPIRED",
      from: "/inbox",
    });

    microsoft.account = null;
    const cancelled = await start();
    const back4 = await microsoft.authorize(cancelled.location.href);
    expect(back4.searchParams.get("error")).toBe("access_denied");
    expect(outcome(await callback(back4, cancelled.flow)).searchParams.get("microsoft")).toBe(
      "MICROSOFT_FAILED",
    );
  });

  it("turns a code into one session only", async () => {
    await setUp();
    microsoft.account = { oid: "oid-max", email: "max@example.com" };
    const started = await start();
    const back = await microsoft.authorize(started.location.href);
    const first = await callback(back, started.flow);
    expect(cookie(first, "hakerl_session")).toBeDefined();
    const replay = await callback(back, started.flow);
    expect(outcome(replay).searchParams.get("microsoft")).toBe("MICROSOFT_FAILED");
    expect(cookie(replay, "hakerl_session")).toBeUndefined();
  });

  it("refuses a blocked or locked account, and does not connect it", async () => {
    await setUp();
    await t.prisma.user.update({ where: { id: maxId }, data: { disabledAt: new Date() } });
    const blocked = await signIn({ oid: "oid-max", email: "max@example.com" });
    expect(outcome(blocked).searchParams.get("microsoft")).toBe("ACCOUNT_DISABLED");
    await t.prisma.user.update({
      where: { id: maxId },
      data: { disabledAt: null, lockedUntil: new Date(Date.now() + 10 * 60 * 1000) },
    });
    const locked = await signIn({ oid: "oid-max", email: "max@example.com" });
    expect(outcome(locked).searchParams.get("microsoft")).toBe("ACCOUNT_LOCKED");
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } });
    expect(row.microsoftOid).toBeNull();
    // Microsoft is no password: nothing counts towards the lock.
    expect(row.failedLoginCount).toBe(0);
  });

  it("asks for the second factor after Microsoft, as after the password", async () => {
    await setUp();
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", member).send({}).expect(200)
    ).body as TwoFactorSetup;
    const code = (shift = 0) => totpCode(setup.secret, totpStep(new Date()) + shift);
    await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", member)
      .send({ code: code() })
      .expect(200);
    await t.prisma.user.update({ where: { id: maxId }, data: { totpLastStep: null } });

    const response = await signIn({ oid: "oid-max", email: "max@example.com" }, "/inbox");
    expect(Object.fromEntries(outcome(response).searchParams)).toEqual({
      microsoft: "second-factor",
      from: "/inbox",
    });
    expect(cookie(response, "hakerl_session")).toBeUndefined();
    const ticket = cookie(response, "hakerl_login");
    expect(ticket).toBeDefined();

    const done = await post(t.app, "/api/auth/login/second-factor")
      .set("Cookie", ticket ?? "")
      .send({ code: code() })
      .expect(200);
    expect((await me(sessionCookie(done))).id).toBe(maxId);
    const succeeded = await t.prisma.auditEvent.findFirstOrThrow({
      where: { kind: "LOGIN_SUCCEEDED", targetUserId: maxId },
      orderBy: { createdAt: "desc" },
    });
    expect(succeeded.details).toEqual({ secondFactor: true, method: "MICROSOFT" });
  });

  it("takes a temporary password away: Microsoft has proven who signs in", async () => {
    await setUp();
    const { temporaryPassword } = (
      await post(t.app, `/api/users/${maxId}/reset-password`).set("Cookie", admin).expect(200)
    ).body as { temporaryPassword: string };
    const session = sessionCookie(await signIn({ oid: "oid-max", email: "max@example.com" }));
    expect((await me(session)).mustChangePassword).toBe(false);
    await get(t.app, "/api/inbox").set("Cookie", session).expect(200);
    // The temporary password does not sign in any more.
    await post(t.app, "/api/auth/login")
      .set("X-Forwarded-For", address())
      .send({ email: "max@example.com", password: temporaryPassword })
      .expect(401);
  });

  it("ends with a reset of the password, from another device and with the block, like any session", async () => {
    await setUp();
    const enter = async () =>
      sessionCookie(await signIn({ oid: "oid-max", email: "max@example.com" }));
    const reset = await enter();
    await post(t.app, `/api/users/${maxId}/reset-password`).set("Cookie", admin).expect(200);
    await get(t.app, "/api/auth/me").set("Cookie", reset).expect(401);

    const first = await enter();
    const second = await enter();
    const sessions = (await get(t.app, "/api/auth/sessions").set("Cookie", second).expect(200))
      .body as { id: string; current: boolean }[];
    for (const session of sessions.filter((entry) => !entry.current)) {
      await del(t.app, `/api/auth/sessions/${session.id}`).set("Cookie", second).expect(204);
    }
    await get(t.app, "/api/auth/me").set("Cookie", first).expect(401);
    await get(t.app, "/api/auth/me").set("Cookie", second).expect(200);

    const blocked = await enter();
    await patch(t.app, `/api/users/${maxId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(200);
    await get(t.app, "/api/auth/me").set("Cookie", blocked).expect(401);
  });

  it("goes nowhere while the sign-in with Microsoft is off", async () => {
    const off = await get(t.app, "/api/auth/microsoft/start?from=/inbox")
      .set("X-Forwarded-For", address())
      .expect(302);
    expect(off.headers["location"]).toBe("/login?microsoft=MICROSOFT_DISABLED&from=%2Finbox");
    await setUp();
    microsoft.account = { oid: "oid-max", email: "max@example.com" };
    const started = await start();
    const back = await microsoft.authorize(started.location.href);
    await settings({ enabled: false, tenantId: TENANT, clientId: CLIENT }).expect(200);
    expect(outcome(await callback(back, started.flow)).searchParams.get("microsoft")).toBe(
      "MICROSOFT_DISABLED",
    );
  });

  it("goes back only to own pages of the app", async () => {
    await setUp();
    for (const from of ["//boese.example", "https://boese.example/x", "/\\boese", "/api/tasks"]) {
      const response = await signIn({ oid: "oid-max", email: "max@example.com" }, from);
      expect(response.headers["location"]).toBe("/");
    }
  });
});

describe("the connection to a Microsoft account (F2)", () => {
  it("can be removed by the user; the next sign-in connects again by the address", async () => {
    await setUp();
    await signIn({ oid: "oid-max", email: "max@example.com" });
    expect(
      (await del(t.app, "/api/auth/microsoft").set("Cookie", member).expect(200)).body,
    ).toEqual({ name: null, linkedAt: null });
    expect(
      (await get(t.app, "/api/auth/microsoft").set("Cookie", member).expect(200)).body,
    ).toEqual({ name: null, linkedAt: null });
    const unlinked = await t.prisma.auditEvent.findFirstOrThrow({
      where: { kind: "MICROSOFT_UNLINKED" },
    });
    expect(unlinked).toMatchObject({ actorId: maxId, targetUserId: maxId });

    const again = await signIn({ oid: "oid-max-neu", email: "max@example.com" });
    expect((await me(sessionCookie(again))).id).toBe(maxId);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).microsoftOid).toBe(
      "oid-max-neu",
    );
  });

  it("can be removed by an admin, only by an admin", async () => {
    await setUp();
    await signIn({ oid: "oid-max", email: "max@example.com" });
    await del(t.app, `/api/users/${maxId}/microsoft`).set("Cookie", member).expect(403);
    await del(t.app, `/api/users/${maxId}/microsoft`).expect(401);
    await del(t.app, `/api/users/${crypto.randomUUID()}/microsoft`)
      .set("Cookie", admin)
      .expect(404);
    await del(t.app, `/api/users/${maxId}/microsoft`).set("Cookie", admin).expect(200);
    expect(
      (await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).microsoftOid,
    ).toBeNull();
    const unlinked = await t.prisma.auditEvent.findFirstOrThrow({
      where: { kind: "MICROSOFT_UNLINKED" },
    });
    expect(unlinked).toMatchObject({ actorId: annaId, targetUserId: maxId });
  });

  it("belongs to the own account: a stranger sees only their own, never with a token", async () => {
    await setUp();
    await signIn({ oid: "oid-max", email: "max@example.com" });
    expect((await get(t.app, "/api/auth/microsoft").set("Cookie", admin).expect(200)).body).toEqual(
      { name: null, linkedAt: null },
    );
    await del(t.app, "/api/auth/microsoft").set("Cookie", admin).expect(200);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: maxId } })).microsoftOid).toBe(
      "oid-max",
    );
    await get(t.app, "/api/auth/microsoft").expect(401);
    const token = (
      await post(t.app, "/api/auth/tokens")
        .set("Cookie", member)
        .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort" })
        .expect(201)
    ).body as { token: string };
    await get(t.app, "/api/auth/microsoft")
      .set("Authorization", `Bearer ${token.token}`)
      .expect(403);
  });
});

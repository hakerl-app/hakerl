import {
  AUDIT_EVENT_KINDS,
  AUDIT_PAGE,
  type AuditEntry,
  type AuditPage,
  type RecoveryCodes,
  type SignInEntry,
  type TwoFactorSetup,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AuditService } from "../src/audit/audit.service.js";
import { totpCode, totpStep } from "../src/auth/totp.js";
import { AuditEventKind } from "../src/generated/prisma/client.js";
import {
  createTestApp,
  del,
  get,
  PASSWORD,
  patch,
  post,
  sessionCookie,
  type TestApp,
} from "./app.js";
import { resetDatabase } from "./database.js";

// The audit log (I5), part 1: the table, reading it, and what signing in writes. Every entry
// holds ids, field names and values of switches, never a password, a code or a typed address.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let memberId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  adminId = (await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" }))
    .id;
  memberId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  await t.createUser({ email: "fremd@example.com", name: "Fremde Person" });
  admin = await t.login("admin@example.com");
  member = await t.login("max@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const audit = async (query = "") =>
  (await get(t.app, `/api/audit${query}`).set("Cookie", admin).expect(200)).body as AuditPage;
/** The kinds, oldest first, without the accounts made for the test. */
const kinds = async (query = "") =>
  (await audit(query)).entries
    .map((entry) => entry.kind)
    .filter((kind) => kind !== "USER_CREATED")
    .reverse();
let addresses = 0;
/** Signs in from an address of its own each time: the limit per address stays out of the way. */
const login = (email: string, password = PASSWORD, address?: string) => {
  addresses += 1;
  return post(t.app, "/api/auth/login")
    .set(
      "X-Forwarded-For",
      address ?? `10.9.${String(Math.floor(addresses / 250))}.${String(1 + (addresses % 250))}`,
    )
    .set("User-Agent", "Testbrowser/1.0")
    .send({ email, password });
};
/** Everything stored, as text: no secret may be in it. */
const stored = async () => JSON.stringify(await t.prisma.auditEvent.findMany());

describe("the audit log (I5)", () => {
  it("has the same kinds as the database", () => {
    expect([...AUDIT_EVENT_KINDS].sort()).toEqual(Object.values(AuditEventKind).sort());
  });

  it("is read by admins only; a member gets 403, a guest 401", async () => {
    await get(t.app, "/api/audit").set("Cookie", member).expect(403);
    await get(t.app, "/api/audit").expect(401);
    await get(t.app, "/api/audit?kind=NONSENSE").set("Cookie", admin).expect(400);
    await get(t.app, "/api/audit?before=quatsch").set("Cookie", admin).expect(400);
    await get(t.app, "/api/audit?before=018f0000-0000-7000-8000-0000000000ff")
      .set("Cookie", admin)
      .expect(400);
  });

  it("records a sign-in with who, where and how", async () => {
    await login("max@example.com", PASSWORD, "10.1.2.3").expect(200);
    const [entry] = (await audit("?kind=LOGIN_SUCCEEDED")).entries;
    expect(entry).toMatchObject({
      kind: "LOGIN_SUCCEEDED",
      actor: { id: memberId, name: "Max Steiner" },
      target: { id: memberId, name: "Max Steiner" },
      project: null,
      ip: "10.1.2.3",
      userAgent: "Testbrowser/1.0",
      details: { secondFactor: false },
    } satisfies Partial<AuditEntry>);
  });

  it("records failed sign-ins without the address typed and without a password", async () => {
    await login("niemand@example.com", "geheim-geheim-1").expect(401);
    await login("max@example.com", "falsch-falsch-falsch").expect(401);
    const entries = (await audit("?kind=LOGIN_FAILED")).entries;
    expect(entries.map((entry) => [entry.target?.id ?? null, entry.details["reason"]])).toEqual([
      [memberId, "PASSWORD"],
      [null, "UNKNOWN_ADDRESS"],
    ]);
    const all = await stored();
    expect(all).not.toContain("niemand@example.com");
    expect(all).not.toContain("geheim-geheim-1");
    expect(all).not.toContain("falsch-falsch-falsch");
  });

  it("records the lock after five wrong passwords, and the tries while locked", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await login("max@example.com", "falsch-falsch-falsch").expect(401);
    }
    await login("max@example.com").expect(429);
    expect(await kinds(`?userId=${memberId}`)).toEqual([
      "LOGIN_SUCCEEDED",
      ...Array<string>(5).fill("LOGIN_FAILED"),
      "ACCOUNT_LOCKED",
      "LOGIN_FAILED",
    ]);
    const [locked] = (await audit("?kind=ACCOUNT_LOCKED")).entries;
    expect(locked).toMatchObject({
      actor: null,
      target: { id: memberId },
      details: { minutes: 15 },
    });
    expect((await audit("?kind=LOGIN_FAILED")).entries[0]?.details).toEqual({ reason: "LOCKED" });
  });

  it("records a refused sign-in of a blocked account", async () => {
    await patch(t.app, `/api/users/${memberId}`).set("Cookie", admin).send({ disabled: true });
    await login("max@example.com").expect(403);
    expect((await audit("?kind=LOGIN_FAILED")).entries[0]).toMatchObject({
      target: { id: memberId },
      details: { reason: "BLOCKED" },
    });
  });

  it("records signing out, a password change and an ended session", async () => {
    const other = await t.login("max@example.com");
    const sessions = (await get(t.app, "/api/auth/sessions").set("Cookie", member).expect(200))
      .body as { id: string; current: boolean }[];
    const notThis = sessions.find((session) => !session.current);
    await del(t.app, `/api/auth/sessions/${notThis?.id ?? ""}`)
      .set("Cookie", member)
      .expect(204);
    await post(t.app, "/api/auth/password")
      .set("Cookie", member)
      .send({ currentPassword: PASSWORD, newPassword: "ein-neues-langes-passwort" })
      .expect(200);
    await post(t.app, "/api/auth/logout").set("Cookie", member).expect(204);
    expect(other).not.toBe(member);
    expect(await kinds(`?userId=${memberId}`)).toEqual([
      "LOGIN_SUCCEEDED",
      "LOGIN_SUCCEEDED",
      "SESSION_REVOKED",
      "PASSWORD_CHANGED",
      "LOGOUT",
    ]);
    expect(await stored()).not.toContain("ein-neues-langes-passwort");
  });

  it("records the second factor: on, sign-in with it, a recovery code, a wrong code, new codes, off", async () => {
    const codeOf = (secret: string) => totpCode(secret, totpStep(new Date()));
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", member).send({}).expect(200)
    ).body as TwoFactorSetup;
    const { recoveryCodes } = (
      await post(t.app, "/api/auth/two-factor/enable")
        .set("Cookie", member)
        .send({ code: codeOf(setup.secret) })
        .expect(200)
    ).body as RecoveryCodes;
    await t.prisma.user.update({ where: { id: memberId }, data: { totpLastStep: null } });
    const ticketOf = async () => {
      const response = await login("max@example.com").expect(202);
      const cookies = response.headers["set-cookie"] as unknown as string[];
      return (
        (cookies.find((cookie) => cookie.startsWith("hakerl_login=")) ?? "").split(";")[0] ?? ""
      );
    };
    const second = (ticket: string, code: string) =>
      post(t.app, "/api/auth/login/second-factor").set("Cookie", ticket).send({ code });
    await second(await ticketOf(), "000000").expect(401);
    const signedIn = sessionCookie(
      await second(await ticketOf(), recoveryCodes[0] ?? "").expect(200),
    );
    await post(t.app, "/api/auth/two-factor/recovery-codes")
      .set("Cookie", signedIn)
      .send({ password: PASSWORD })
      .expect(200);
    await post(t.app, "/api/auth/two-factor/disable")
      .set("Cookie", signedIn)
      .send({ password: PASSWORD, code: codeOf(setup.secret) })
      .expect(204);
    expect(await kinds(`?userId=${memberId}`)).toEqual([
      "LOGIN_SUCCEEDED",
      "TWO_FACTOR_ENABLED",
      "LOGIN_FAILED",
      "LOGIN_SUCCEEDED",
      "RECOVERY_CODE_USED",
      "RECOVERY_CODES_RENEWED",
      "TWO_FACTOR_DISABLED",
    ]);
    const signIn = (await audit("?kind=LOGIN_SUCCEEDED")).entries[0];
    expect(signIn?.details).toEqual({ secondFactor: true });
    expect((await audit("?kind=LOGIN_FAILED")).entries[0]?.details).toEqual({ reason: "CODE" });
    const all = await stored();
    for (const code of recoveryCodes) expect(all).not.toContain(code);
    expect(all).not.toContain(setup.secret);
  });

  it("filters by kind and person, and comes in pages, newest first", async () => {
    for (let index = 0; index < AUDIT_PAGE + 5; index += 1) {
      await t.prisma.auditEvent.create({
        data: { kind: "LOGOUT", actorId: adminId, targetUserId: adminId },
      });
    }
    const first = await audit("?kind=LOGOUT");
    expect(first.entries).toHaveLength(AUDIT_PAGE);
    expect(first.next).not.toBeNull();
    const second = await audit(`?kind=LOGOUT&before=${first.next ?? ""}`);
    expect(second.entries).toHaveLength(5);
    expect(second.next).toBeNull();
    const seen = [...first.entries, ...second.entries].map((entry) => entry.id);
    expect(new Set(seen).size).toBe(AUDIT_PAGE + 5);
    expect(await kinds(`?userId=${memberId}`)).toEqual(["LOGIN_SUCCEEDED"]);
  });

  it("names a project only for an admin who may read it", async () => {
    const own = (
      await post(t.app, "/api/projects")
        .set("Cookie", admin)
        .send({ name: "Admin intern", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    const hidden = (
      await post(t.app, "/api/projects")
        .set("Cookie", member)
        .send({ name: "Geheimes Projekt", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    for (const projectId of [own, hidden]) {
      await t.prisma.auditEvent.create({ data: { kind: "PROJECT_AI", projectId } });
    }
    const projects = (await audit("?kind=PROJECT_AI")).entries.map((entry) => entry.project);
    expect(projects).toEqual([
      { id: hidden, name: null },
      { id: own, name: "Admin intern" },
    ]);
  });

  it("forgets entries after 365 days", async () => {
    const old = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000);
    await t.prisma.auditEvent.create({ data: { kind: "LOGOUT", createdAt: old } });
    const before = await t.prisma.auditEvent.count();
    expect(await t.app.get(AuditService).purgeExpired()).toBe(1);
    // The entries of this test (accounts and sign-ins) are young and stay.
    expect(await t.prisma.auditEvent.count()).toBe(before - 1);
  });
});

describe("the own sign-ins (I5)", () => {
  it("shows a user the attempts at the own account, and nothing of others", async () => {
    await login("max@example.com", "falsch-falsch-falsch").expect(401);
    await login("fremd@example.com", "falsch-falsch-falsch").expect(401);
    await login("niemand@example.com", "falsch-falsch-falsch").expect(401);
    const mine = (await get(t.app, "/api/auth/sign-ins").set("Cookie", member).expect(200))
      .body as SignInEntry[];
    expect(mine.map((entry) => [entry.kind, entry.reason])).toEqual([
      ["LOGIN_FAILED", "PASSWORD"],
      ["LOGIN_SUCCEEDED", null],
    ]);
    await get(t.app, "/api/auth/sign-ins").expect(401);
  });
});

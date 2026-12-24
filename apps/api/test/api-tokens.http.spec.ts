import "reflect-metadata";

import { readFileSync } from "node:fs";

import {
  API_TOKEN_PATTERN,
  API_TOKENS_PER_USER,
  type ApiTokenInfo,
  type CreatedApiToken,
  type CurrentUser,
  type ProjectInfo,
  type TwoFactorSetup,
} from "@hakerl/shared";
import { RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { ModulesContainer, Reflector } from "@nestjs/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ApiTokensService } from "../src/auth/api-tokens.service.js";
import { hashPassword } from "../src/auth/password.js";
import type { ApiError } from "../src/common/api-error.js";
import type { Prisma } from "../src/generated/prisma/client.js";
import { IS_PUBLIC, REQUIRED_ROLES, SESSION_ONLY } from "../src/auth/auth.decorators.js";
import { SessionsCleanup } from "../src/auth/sessions.cleanup.js";
import { totpCode, totpStep } from "../src/auth/totp.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Personal access tokens (F5, spec 4.8, plan step 5): a script signs
// in with `Authorization: Bearer …` and acts as its user, with the role "Mitglied", on fewer
// routes than a browser.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";

let t: TestApp;
let admin: string;
let member: string;
let adminId: string;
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
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .expect(200);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

/** Makes a token with a session, as the settings page does. */
async function issue(
  cookie: string,
  extra: {
    name?: string;
    readOnly?: boolean;
    days?: number;
    code?: string;
    password?: string;
  } = {},
): Promise<CreatedApiToken> {
  const response = await post(t.app, "/api/auth/tokens")
    .set("Cookie", cookie)
    .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort", ...extra })
    .expect(201);
  return response.body as CreatedApiToken;
}

const bearer = (token: string) => `Bearer ${token}`;
/** A request of a script: no cookie, no CSRF header, only the token. */
const script = (token: string) => {
  const server = request(t.app.getHttpServer());
  return {
    get: (path: string) => server.get(path).set("Authorization", bearer(token)),
    post: (path: string) => server.post(path).set("Authorization", bearer(token)),
    patch: (path: string) => server.patch(path).set("Authorization", bearer(token)),
    put: (path: string) => server.put(path).set("Authorization", bearer(token)),
    delete: (path: string) => server.delete(path).set("Authorization", bearer(token)),
  };
};
const refusals = async () =>
  (
    await t.prisma.auditEvent.findMany({
      where: { kind: "API_TOKEN_REFUSED" },
      orderBy: { createdAt: "asc" },
    })
  ).map((event) => event.details as { reason: string; tokenId: string });

describe("making an access token (F5)", () => {
  it("asks for the password, shows the token once and keeps only its hash", async () => {
    const wrong = await post(t.app, "/api/auth/tokens")
      .set("Cookie", member)
      .send({ name: "Skript", readOnly: true, password: "falsch-falsch-falsch" })
      .expect(400);
    expect(wrong.body).toMatchObject({ code: "WRONG_PASSWORD" });

    const made = await issue(member, { name: "  Auswertung  ", readOnly: true, days: 30 });
    expect(made.token).toMatch(API_TOKEN_PATTERN);
    expect(made.info).toMatchObject({
      name: "Auswertung",
      readOnly: true,
      hint: made.token.slice(-4),
      lastUsedAt: null,
    });
    const days = (Date.parse(made.info.expiresAt) - Date.parse(made.info.createdAt)) / 86_400_000;
    expect(days).toBeCloseTo(30, 3);

    const stored = await t.prisma.apiToken.findMany({ where: { userId: memberId } });
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(made.token);

    const list = (await get(t.app, "/api/auth/tokens").set("Cookie", member).expect(200))
      .body as ApiTokenInfo[];
    expect(list).toEqual([made.info]);
    expect(JSON.stringify(list)).not.toContain(made.token);
    // Somebody else's list does not show it.
    expect((await get(t.app, "/api/auth/tokens").set("Cookie", admin).expect(200)).body).toEqual(
      [],
    );
  });

  it("refuses a name that is too long, a life beyond a year and an unknown field", async () => {
    for (const body of [
      { name: "x".repeat(61), readOnly: false, password: "ein-langes-passwort" },
      { name: "", readOnly: false, password: "ein-langes-passwort" },
      { name: "Skript", readOnly: false, days: 366, password: "ein-langes-passwort" },
      { name: "Skript", readOnly: false, days: 0, password: "ein-langes-passwort" },
      { name: "Skript", readOnly: false, password: "ein-langes-passwort", role: "ADMIN" },
    ]) {
      await post(t.app, "/api/auth/tokens").set("Cookie", member).send(body).expect(400);
    }
    expect(await t.prisma.apiToken.count()).toBe(0);
  });

  it("asks for the code of the second factor where there is one", async () => {
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", member).send({}).expect(200)
    ).body as TwoFactorSetup;
    const step = totpStep(new Date());
    await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", member)
      .send({ code: totpCode(setup.secret, step) })
      .expect(200);
    await t.prisma.user.update({ where: { id: memberId }, data: { totpLastStep: null } });

    const without = await post(t.app, "/api/auth/tokens")
      .set("Cookie", member)
      .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort" })
      .expect(400);
    expect(without.body).toMatchObject({ code: "INVALID_CODE" });
    await post(t.app, "/api/auth/tokens")
      .set("Cookie", member)
      .send({ name: "Skript", readOnly: false, password: "ein-langes-passwort", code: "000000" })
      .expect(400);
    const made = await issue(member, { code: totpCode(setup.secret, step) });
    expect(made.token).toMatch(API_TOKEN_PATTERN);
  });

  it("is not made when the account changed while the password was checked", async () => {
    // The request checks the password against the row it found; a block, a new password or a
    // second factor that commits meanwhile has already ended all tokens. The token that this
    // request would make must not come after it.
    const tokens = t.app.get(ApiTokensService);
    const found = await t.prisma.user.findUniqueOrThrow({ where: { id: memberId } });
    const session = await t.prisma.session.findFirstOrThrow({ where: { userId: memberId } });
    const input = { name: "Skript", readOnly: false, days: 90, password: "ein-langes-passwort" };
    const codeOf = (promise: Promise<unknown>) =>
      promise.then(
        () => "MADE",
        (error: unknown) => (error as ApiError).getResponse() as { code: string },
      );
    const meanwhile = async (data: Prisma.UserUpdateInput) => {
      const before = await t.prisma.user.findUniqueOrThrow({ where: { id: memberId } });
      await t.prisma.user.update({ where: { id: memberId }, data });
      const result = await codeOf(tokens.create(found, session.id, input, {}));
      await t.prisma.user.update({
        where: { id: memberId },
        data: {
          passwordHash: before.passwordHash,
          totpEnabledAt: before.totpEnabledAt,
          disabledAt: before.disabledAt,
        },
      });
      return result;
    };
    expect(
      await meanwhile({ passwordHash: await hashPassword("ein-anderes-passwort") }),
    ).toMatchObject({ code: "WRONG_PASSWORD" });
    expect(await meanwhile({ totpEnabledAt: new Date() })).toMatchObject({ code: "INVALID_CODE" });
    expect(await meanwhile({ disabledAt: new Date() })).toMatchObject({ code: "UNAUTHENTICATED" });
    await t.prisma.session.delete({ where: { id: session.id } });
    expect(await codeOf(tokens.create(found, session.id, input, {}))).toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(await t.prisma.apiToken.count()).toBe(0);
  });

  it("makes at most ten tokens a person", async () => {
    for (let n = 0; n < API_TOKENS_PER_USER; n++) await issue(member, { name: `Skript ${n}` });
    const beyond = await post(t.app, "/api/auth/tokens")
      .set("Cookie", member)
      .send({ name: "Zu viel", readOnly: false, password: "ein-langes-passwort" })
      .expect(400);
    expect(beyond.body).toMatchObject({ code: "TOO_MANY_TOKENS" });
    // Another person has a limit of their own.
    await issue(admin);
  });

  it("writes making and revoking to the audit log, and revokes only own tokens", async () => {
    const made = await issue(member);
    await del(t.app, `/api/auth/tokens/${made.info.id}`).set("Cookie", admin).expect(404);
    await del(t.app, `/api/auth/tokens/${made.info.id}`).set("Cookie", member).expect(204);
    await del(t.app, `/api/auth/tokens/${made.info.id}`).set("Cookie", member).expect(404);
    await script(made.token).get("/api/projects").expect(401);
    const events = await t.prisma.auditEvent.findMany({
      where: { kind: { in: ["API_TOKEN_CREATED", "API_TOKEN_REVOKED"] } },
      orderBy: { createdAt: "asc" },
    });
    expect(events.map((event) => [event.kind, event.actorId, event.targetUserId])).toEqual([
      ["API_TOKEN_CREATED", memberId, memberId],
      ["API_TOKEN_REVOKED", memberId, memberId],
    ]);
    expect(events[0]?.details).toMatchObject({ tokenId: made.info.id, readOnly: false, days: 90 });
  });
});

describe("signing in with an access token (F5)", () => {
  it("needs no CSRF header, unlike a cookie", async () => {
    const { token } = await issue(member);
    const made = await script(token)
      .post("/api/projects")
      .send({ name: "Aus dem Skript", visibility: "PRIVATE" });
    expect(made.status).toBe(201);
    expect((made.body as ProjectInfo).name).toBe("Aus dem Skript");
    const refused = await request(t.app.getHttpServer())
      .post("/api/projects")
      .set("Cookie", member)
      .send({ name: "Ohne Kopfzeile", visibility: "PRIVATE" })
      .expect(403);
    expect(refused.body).toMatchObject({ code: "CSRF_REJECTED" });
  });

  it("uses only the token, never the cookie as well", async () => {
    const { token } = await issue(member);
    const me = await script(token).get("/api/auth/me").set("Cookie", admin).expect(200);
    expect((me.body as CurrentUser).id).toBe(memberId);
    // A wrong token is not saved by a good cookie.
    await request(t.app.getHttpServer())
      .get("/api/auth/me")
      .set("Cookie", member)
      .set("Authorization", "Bearer hakerl_pat_erfunden")
      .expect(401);
    await request(t.app.getHttpServer())
      .post("/api/projects")
      .set("Cookie", member)
      .set("Authorization", "Bearer ")
      .send({ name: "x" })
      .expect(401);
    // Another scheme (a proxy in front with Basic auth) leaves the request to the cookie.
    await get(t.app, "/api/auth/me")
      .set("Cookie", member)
      .set("Authorization", "Basic dXNlcjpwYXNz")
      .expect(200);
    await request(t.app.getHttpServer())
      .post("/api/projects")
      .set("Cookie", member)
      .set("Authorization", "Basic dXNlcjpwYXNz")
      .send({ name: "x" })
      .expect(403);
  });

  it("acts as its user: sees what the user sees and nothing else", async () => {
    const own = (
      await post(t.app, "/api/projects")
        .set("Cookie", member)
        .send({ name: "Eigenes", visibility: "PRIVATE" })
        .expect(201)
    ).body as ProjectInfo;
    const foreign = (
      await post(t.app, "/api/projects")
        .set("Cookie", admin)
        .send({ name: "Fremdes", visibility: "PRIVATE" })
        .expect(201)
    ).body as ProjectInfo;
    const { token } = await issue(member);
    const list = (await script(token).get("/api/projects").expect(200)).body as ProjectInfo[];
    expect(list.map((project) => project.name)).toEqual(["Eigenes"]);
    await script(token).get(`/api/projects/${own.id}`).expect(200);
    await script(token).get(`/api/projects/${foreign.id}`).expect(404);
    await script(token).patch(`/api/projects/${foreign.id}`).send({ name: "Meins" }).expect(404);
    // The token of another person does not reach the member's project either.
    const stranger = await issue(await t.login("fremd@example.com"));
    await script(stranger.token).get(`/api/projects/${own.id}`).expect(404);
  });

  it("reads only, where the token says so; a call of the AI counts as writing", async () => {
    const { token, info } = await issue(member, { readOnly: true });
    await script(token).get("/api/projects").expect(200);
    await script(token).get("/api/my-day").expect(200);
    const write = await script(token).post("/api/projects").send({ name: "x" }).expect(403);
    expect(write.body).toMatchObject({ code: "TOKEN_READ_ONLY" });
    await script(token)
      .post(`/api/ai/tasks/${adminId}/summary`)
      .send({})
      .expect(403)
      .expect((response) => {
        expect(response.body).toMatchObject({ code: "TOKEN_READ_ONLY" });
      });
    await script(token).delete(`/api/projects/${adminId}/favorite`).expect(403);
    // Written to the audit log once a minute, not once a request.
    expect(await refusals()).toEqual([{ tokenId: info.id, reason: "READ_ONLY" }]);
  });

  it("gives an admin's token no admin rights", async () => {
    const { token } = await issue(admin);
    const me = (await script(token).get("/api/auth/me").expect(200)).body as CurrentUser;
    expect(me).toMatchObject({ id: adminId, role: "MEMBER" });
    for (const path of ["/api/users", "/api/audit", "/api/system", "/api/ai/settings"]) {
      const response = await script(token).get(path).expect(403);
      expect(response.body).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    }
    await script(token).patch(`/api/users/${memberId}`).send({ disabled: true }).expect(403);
    expect((await t.prisma.user.findUniqueOrThrow({ where: { id: memberId } })).disabledAt).toBe(
      null,
    );
  });

  it("does not open the routes of a session: account, devices, tokens, settings", async () => {
    const { token } = await issue(member);
    const client = script(token);
    const calls = {
      "GET sessions": () => client.get("/api/auth/sessions"),
      "GET sign-ins": () => client.get("/api/auth/sign-ins"),
      "GET two-factor": () => client.get("/api/auth/two-factor"),
      "GET policy": () => client.get("/api/auth/policy"),
      "GET tokens": () => client.get("/api/auth/tokens"),
      "POST tokens": () =>
        client.post("/api/auth/tokens").send({ name: "x", readOnly: false, password: "x" }),
      "POST logout": () => client.post("/api/auth/logout"),
      "POST password": () =>
        client.post("/api/auth/password").send({ currentPassword: "a", newPassword: "b" }),
      "PATCH profile": () => client.patch("/api/profile").send({ name: "Neu" }),
      "GET push": () => client.get("/api/push/subscriptions"),
      "GET notification settings": () => client.get("/api/notifications/settings"),
      "PUT notification settings": () => client.put("/api/notifications/settings").send({}),
      "GET teams channel": () => client.get(`/api/projects/${memberId}/teams`),
    };
    for (const [label, call] of Object.entries(calls)) {
      const response = await call();
      expect(response.status, label).toBe(403);
      expect(response.body, label).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    }
    // The bell itself is the user's data, not a setting.
    await client.get("/api/notifications/count").expect(200);
  });

  it("goes nowhere while the password must be changed or a second factor set up", async () => {
    const { token } = await issue(member);
    await t.prisma.user.update({ where: { id: memberId }, data: { mustChangePassword: true } });
    const pending = await script(token).get("/api/auth/me").expect(403);
    expect(pending.body).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });
    await t.prisma.user.update({ where: { id: memberId }, data: { mustChangePassword: false } });

    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: true })
      .expect(200);
    const setup = await script(token).get("/api/auth/me").expect(403);
    expect(setup.body).toMatchObject({ code: "TWO_FACTOR_SETUP_REQUIRED" });
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: false })
      .expect(200);
    await script(token).get("/api/auth/me").expect(200);
  });

  it("notes when it was last used, at most every five minutes", async () => {
    const { token, info } = await issue(member);
    await script(token).get("/api/projects").expect(200);
    const first = await t.prisma.apiToken.findUniqueOrThrow({ where: { id: info.id } });
    expect(first.lastUsedAt).not.toBe(null);
    await script(token).get("/api/projects").expect(200);
    const second = await t.prisma.apiToken.findUniqueOrThrow({ where: { id: info.id } });
    expect(second.lastUsedAt).toEqual(first.lastUsedAt);
  });

  it("counts at most 120 requests a minute per token", () => {
    const tokens = t.app.get(ApiTokensService);
    const minute = Date.UTC(2026, 10, 30, 9, 0);
    for (let n = 0; n < 120; n++) expect(tokens.allow("a", minute + n)).toBe(true);
    expect(tokens.allow("a", minute + 59_999)).toBe(false);
    expect(tokens.allow("b", minute + 59_999)).toBe(true);
    expect(tokens.allow("a", minute + 60_000)).toBe(true);
  });
});

describe("the life of an access token (F5)", () => {
  it("runs out after its days, is then refused and tidied up", async () => {
    const { token, info } = await issue(member, { days: 1 });
    await t.prisma.apiToken.update({
      where: { id: info.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await script(token).get("/api/projects").expect(401);
    await script(token).get("/api/projects").expect(401);
    expect(await refusals()).toEqual([{ tokenId: info.id, reason: "EXPIRED" }]);
    expect((await get(t.app, "/api/auth/tokens").set("Cookie", member).expect(200)).body).toEqual(
      [],
    );
    expect(await t.app.get(SessionsCleanup).removeExpiredTokens()).toBe(1);
    expect(await t.prisma.apiToken.count()).toBe(0);
  });

  it("survives a sign-out, ends with a block and with a new password", async () => {
    const first = await issue(member);
    await post(t.app, "/api/auth/logout").set("Cookie", member).expect(204);
    await script(first.token).get("/api/projects").expect(200);

    await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(200);
    await script(first.token).get("/api/projects").expect(401);
    await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ disabled: false })
      .expect(200);

    const second = await issue(await t.login("max@example.com"));
    await post(t.app, `/api/users/${memberId}/reset-password`)
      .set("Cookie", admin)
      .send({ password: "ein-neues-passwort-1" })
      .expect(200);
    await script(second.token).get("/api/projects").expect(401);
    expect(await t.prisma.apiToken.count({ where: { userId: memberId } })).toBe(0);
  });

  it("ends when the user changes the password or switches on a second factor", async () => {
    const first = await issue(member);
    await post(t.app, "/api/auth/password")
      .set("Cookie", member)
      .send({ currentPassword: "ein-langes-passwort", newPassword: "ein-anderes-passwort" })
      .expect(200);
    await script(first.token).get("/api/projects").expect(401);

    const second = await issue(member, { password: "ein-anderes-passwort" });
    const setup = (
      await post(t.app, "/api/auth/two-factor/setup").set("Cookie", member).send({}).expect(200)
    ).body as TwoFactorSetup;
    await post(t.app, "/api/auth/two-factor/enable")
      .set("Cookie", member)
      .send({ code: totpCode(setup.secret, totpStep(new Date())) })
      .expect(200);
    await script(second.token).get("/api/projects").expect(401);
    expect(await t.prisma.apiToken.count({ where: { userId: memberId } })).toBe(0);
  });
});

/**
 * Every route a token reaches, from the decorators of the controllers. A new route is
 * reachable by a token only by a choice made here: the list is checked in and is the source
 * of the table in docs/API.md.
 */
describe("the routes a token reaches (F5)", () => {
  it("are exactly the checked-in list", () => {
    const reflector = t.app.get(Reflector);
    const reached: string[] = [];
    for (const module of t.app.get(ModulesContainer).values()) {
      for (const wrapper of module.controllers.values()) {
        const controller = wrapper.metatype as (new (...args: never[]) => unknown) | null;
        if (!controller) continue;
        const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? "");
        const prototype = controller.prototype as Record<string, unknown>;
        for (const key of Object.getOwnPropertyNames(prototype)) {
          const handler = prototype[key];
          if (key === "constructor" || typeof handler !== "function") continue;
          const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
          if (path === undefined) continue;
          const targets = [handler, controller];
          if (
            reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets) ||
            reflector.getAllAndOverride<boolean | undefined>(SESSION_ONLY, targets) ||
            reflector.getAllAndOverride<unknown>(REQUIRED_ROLES, targets)
          ) {
            continue;
          }
          const method =
            RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
          const route = ["api", base, path]
            .flatMap((part) => part.split("/"))
            .filter((part) => part !== "")
            .join("/");
          reached.push(`${method} /${route}`);
        }
      }
    }
    const listed = readFileSync(new URL("./api-token-routes.txt", import.meta.url), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));
    const sort = (routes: string[]) =>
      [...routes].sort((a, b) => {
        const [, left = ""] = a.split(" ");
        const [, right = ""] = b.split(" ");
        return left === right ? a.localeCompare(b) : left.localeCompare(right);
      });
    if (process.env["PRINT_TOKEN_ROUTES"]) console.log(sort(reached).join("\n"));
    expect(sort(reached)).toEqual(listed);
  });

  it("are the table of docs/API.md, which says which of them a read-only token may use", () => {
    const listed = readFileSync(new URL("./api-token-routes.txt", import.meta.url), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));
    const guide = readFileSync(new URL("../../../docs/API.md", import.meta.url), "utf8");
    const rows = [...guide.matchAll(/^\| `([A-Z]+ \/api\/\S*)` \| (ja|nein) \|$/gm)];
    expect(rows.map((row) => row[1])).toEqual(listed);
    for (const [, route = "", readOnly] of rows) {
      expect(readOnly, route).toBe(route.startsWith("GET ") ? "ja" : "nein");
    }
  });
});

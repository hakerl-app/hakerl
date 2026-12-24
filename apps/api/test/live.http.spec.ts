import type { AddressInfo } from "node:net";

import { API_TOKEN_PREFIX, LIVE_CLOSE, LIVE_MAX_CONNECTIONS } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { hashSessionToken, newSessionToken } from "../src/auth/session-cookie.js";
import { LiveGateway } from "../src/live/live.gateway.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// D6, the live connection at /api/live: only from Hakerl's own origin, only with a session
// that may be used (the rules of the AuthGuard), and it ends with the session.

let t: TestApp;
let port: number;
let admin: string;
let member: string;
let memberId: string;
const open: WebSocket[] = [];

beforeAll(async () => {
  t = await createTestApp();
  await t.app.listen(0, "127.0.0.1");
  port = (t.app.getHttpServer().address() as AddressInfo).port;
});

beforeEach(async () => {
  for (const socket of open.splice(0)) socket.terminate();
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("max@example.com");
});

afterAll(async () => {
  for (const socket of open.splice(0)) socket.terminate();
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .catch(() => undefined);
  await t.close();
});

const own = () => `http://127.0.0.1:${String(port)}`;

interface Opened {
  socket: WebSocket;
  /** The first message, or the code the server closed with. */
  first: Promise<{ message?: unknown; code?: number }>;
  closed: Promise<number>;
}

/** Opens the live connection as a browser would, with the cookie and an origin. */
function connect(
  cookie: string | null,
  origin: string | null = own(),
  extra: Record<string, string> = {},
): Opened {
  const headers: Record<string, string> = { ...extra };
  if (cookie) headers["Cookie"] = cookie;
  if (origin) headers["Origin"] = origin;
  const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live`, { headers });
  open.push(socket);
  const closed = new Promise<number>((resolve) => {
    socket.on("close", (code) => {
      resolve(code);
    });
  });
  const first = new Promise<{ message?: unknown; code?: number }>((resolve) => {
    socket.once("message", (data: Buffer) => {
      resolve({ message: JSON.parse(data.toString()) as unknown });
    });
    void closed.then((code) => {
      resolve({ code });
    });
  });
  return { socket, first, closed };
}

describe("the live connection (D6)", () => {
  it("says hello to a signed-in browser of its own origin", async () => {
    expect(await connect(member).first).toEqual({ message: { type: "hello" } });
  });

  it("is closed without a session, or with one that has expired", async () => {
    expect(await connect(null).first).toEqual({ code: LIVE_CLOSE.UNAUTHENTICATED });
    expect(await connect("hakerl_session=erfunden-erfunden-erfunden-123").first).toEqual({
      code: LIVE_CLOSE.UNAUTHENTICATED,
    });
    await t.prisma.session.updateMany({
      where: { userId: memberId },
      data: { lastUsedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    expect(await connect(member).first).toEqual({ code: LIVE_CLOSE.UNAUTHENTICATED });
  });

  it("is closed for an access token: live events need a session (F5)", async () => {
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    await t.prisma.apiToken.create({
      data: {
        userId: memberId,
        name: "Skript",
        tokenHash: hashSessionToken(secret),
        hint: secret.slice(-4),
        readOnly: false,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const opened = connect(null, own(), { Authorization: `Bearer ${secret}` });
    expect(await opened.first).toEqual({ code: LIVE_CLOSE.UNAUTHENTICATED });
  });

  it("is closed from a foreign origin or without one: no other site can listen in", async () => {
    expect(await connect(member, "https://boese.example").first).toEqual({
      code: LIVE_CLOSE.FORBIDDEN,
    });
    expect(await connect(member, null).first).toEqual({ code: LIVE_CLOSE.FORBIDDEN });
    expect(await connect(member, `http://127.0.0.1:${String(port + 1)}`).first).toEqual({
      code: LIVE_CLOSE.FORBIDDEN,
    });
  });

  it("is closed while the temporary password or the second factor waits", async () => {
    await t.prisma.user.update({ where: { id: memberId }, data: { mustChangePassword: true } });
    expect(await connect(member).first).toEqual({ code: LIVE_CLOSE.FORBIDDEN });
    await t.prisma.user.update({ where: { id: memberId }, data: { mustChangePassword: false } });
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: true })
      .expect(200);
    expect(await connect(member).first).toEqual({ code: LIVE_CLOSE.FORBIDDEN });
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: false })
      .expect(200);
    expect(await connect(member).first).toEqual({ message: { type: "hello" } });
  });

  it("takes at most twenty connections of one user", async () => {
    const many = Array.from({ length: LIVE_MAX_CONNECTIONS }, () => connect(member));
    for (const one of many) expect(await one.first).toEqual({ message: { type: "hello" } });
    expect(await connect(member).first).toEqual({ code: LIVE_CLOSE.TOO_MANY });
    // Another user is not counted with them.
    expect(await connect(admin).first).toEqual({ message: { type: "hello" } });
  });
});

describe("the end of a session ends its live connections", () => {
  it("on sign-out", async () => {
    const live = connect(member);
    await live.first;
    await post(t.app, "/api/auth/logout").set("Cookie", member).expect(204);
    expect(await live.closed).toBe(LIVE_CLOSE.UNAUTHENTICATED);
  });

  it("when the session is ended from another browser, and only that one", async () => {
    const other = await t.login("max@example.com");
    const ended = connect(member);
    const kept = connect(other);
    await ended.first;
    await kept.first;
    const sessions = (await get(t.app, "/api/auth/sessions").set("Cookie", other).expect(200))
      .body as { id: string; current: boolean }[];
    const target = sessions.find((session) => !session.current);
    await del(t.app, `/api/auth/sessions/${target?.id ?? ""}`)
      .set("Cookie", other)
      .expect(204);
    expect(await ended.closed).toBe(LIVE_CLOSE.UNAUTHENTICATED);
    expect(kept.socket.readyState).toBe(WebSocket.OPEN);
  });

  it("when the account is blocked, and when an admin resets the password", async () => {
    const live = connect(member);
    await live.first;
    await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(200);
    expect(await live.closed).toBe(LIVE_CLOSE.UNAUTHENTICATED);

    await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ disabled: false })
      .expect(200);
    const again = connect(await t.login("max@example.com"));
    await again.first;
    await post(t.app, `/api/users/${memberId}/reset-password`).set("Cookie", admin).expect(200);
    expect(await again.closed).toBe(LIVE_CLOSE.UNAUTHENTICATED);
  });

  it("when the user changes the password: the other browsers, not this one", async () => {
    const other = await t.login("max@example.com");
    const here = connect(member);
    const there = connect(other);
    await here.first;
    await there.first;
    await post(t.app, "/api/auth/password")
      .set("Cookie", member)
      .send({ currentPassword: "ein-langes-passwort", newPassword: "ein-anderes-langes-passwort" })
      .expect(200);
    expect(await there.closed).toBe(LIVE_CLOSE.UNAUTHENTICATED);
    expect(here.socket.readyState).toBe(WebSocket.OPEN);
  });

  it("when the session expires or vanishes by another way: the check every few minutes", async () => {
    const live = connect(member);
    await live.first;
    await t.prisma.session.deleteMany({ where: { userId: memberId } });
    await t.app.get(LiveGateway).recheck();
    expect(await live.closed).toBe(LIVE_CLOSE.UNAUTHENTICATED);
  });
});

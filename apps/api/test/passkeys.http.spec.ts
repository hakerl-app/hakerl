import type { PasskeyInfo, PasskeysInfo, SignInEntry } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, PASSWORD, post, sessionCookie, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";
import { PasskeyDevice } from "./passkey-device.js";

// Signing in with a passkey (I13, spec 4.8). The device is one in software
// (passkey-device.ts), which signs like a real one and can be made to lie.

const APP = "https://hakerl.example.at";

let t: TestApp;
const ids: Record<string, string> = {};
const cookies: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  await setAddress(APP);
  for (const who of ["anna", "fremd", "chef"]) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        role: who === "chef" ? "ADMIN" : "MEMBER",
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
});
afterAll(async () => {
  await t.close();
});

async function setAddress(publicUrl: string) {
  await t.prisma.systemSetting.upsert({
    where: { key: "app" },
    create: { key: "app", value: { publicUrl } },
    update: { value: { publicUrl } },
  });
}
const cookie = (who: string) => cookies[who] ?? "";
/** The cookie of the open request to the device, as the browser sends it back. */
const ticketOf = (response: { headers: Record<string, unknown> }) =>
  ((response.headers["set-cookie"] as string[] | undefined) ?? [])
    .find((entry) => entry.startsWith("hakerl_passkey="))
    ?.split(";")[0] ?? "";

const begin = (who: string, password = PASSWORD) =>
  post(t.app, "/api/auth/passkeys/options").set("Cookie", cookie(who)).send({ password });

async function add(who: string, device: PasskeyDevice, name = "Handy") {
  const options = await begin(who).expect(200);
  return post(t.app, "/api/auth/passkeys")
    .set("Cookie", `${cookie(who)}; ${ticketOf(options)}`)
    .send({ name, credential: device.register(options.body.challenge as string) });
}
async function beginLogin() {
  const response = await post(t.app, "/api/auth/passkeys/login/options").expect(200);
  return { challenge: response.body.challenge as string, ticket: ticketOf(response), response };
}
const finish = (ticket: string, credential: object) =>
  post(t.app, "/api/auth/passkeys/login").set("Cookie", ticket).send({ credential });
async function signIn(device: PasskeyDevice) {
  const { challenge, ticket } = await beginLogin();
  return finish(ticket, device.signIn(challenge));
}
const list = async (who: string) =>
  (await get(t.app, "/api/auth/passkeys").set("Cookie", cookie(who)).expect(200))
    .body as PasskeysInfo;

describe("adding a passkey (I13)", () => {
  it("asks for the password, and shows name and dates but never the key", async () => {
    expect((await begin("anna", "falsch-falsch").expect(400)).body.code).toBe("WRONG_PASSWORD");
    const options = await begin("anna").expect(200);
    expect(options.body).toMatchObject({
      rp: { id: "hakerl.example.at", name: "Hakerl" },
      user: { name: "anna@example.com" },
      attestation: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    const device = new PasskeyDevice(APP);
    expect((await add("anna", device, "Laptop")).status).toBe(201);
    const info = await list("anna");
    expect(info.origin).toBe(APP);
    expect(info.passkeys).toMatchObject([{ name: "Laptop", lastUsedAt: null }]);
    expect(Object.keys(info.passkeys[0] ?? {}).sort()).toEqual([
      "createdAt",
      "id",
      "lastUsedAt",
      "name",
    ]);
    // The next request names it, so that the same device is not added twice.
    expect((await begin("anna").expect(200)).body.excludeCredentials).toMatchObject([
      { id: device.id },
    ]);
    expect((await add("anna", device)).body.code).toBe("PASSKEY_REFUSED");
    expect(
      await t.prisma.auditEvent.count({
        where: { kind: "PASSKEY_ADDED", actorId: ids["anna"] ?? "" },
      }),
    ).toBe(1);
  });

  it("takes only an answer of a device that checked the person, for this address", async () => {
    const unchecked = new PasskeyDevice(APP);
    unchecked.verified = false;
    for (const device of [
      unchecked,
      new PasskeyDevice("https://hakerl.example.at.boese.example"),
      new PasskeyDevice("https://boese.example", "hakerl.example.at"),
      new PasskeyDevice("http://hakerl.example.at"),
    ]) {
      const response = await add("anna", device);
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("PASSKEY_REFUSED");
    }
    expect((await list("anna")).passkeys).toEqual([]);
  });

  it("uses a request to the device once, in the browser and for the person it was made for", async () => {
    const options = await begin("anna").expect(200);
    const ticket = ticketOf(options);
    const challenge = options.body.challenge as string;
    const send = (who: string, device: PasskeyDevice, sent = ticket) =>
      post(t.app, "/api/auth/passkeys")
        .set("Cookie", `${cookie(who)}; ${sent}`)
        .send({ name: "X", credential: device.register(challenge) });
    expect((await send("fremd", new PasskeyDevice(APP))).body.code).toBe("PASSKEY_EXPIRED");
    expect((await send("anna", new PasskeyDevice(APP), "")).body.code).toBe("PASSKEY_EXPIRED");
    await send("anna", new PasskeyDevice(APP)).expect(201);
    expect((await send("anna", new PasskeyDevice(APP))).body.code).toBe("PASSKEY_EXPIRED");
    // Nor for signing in, and not after five minutes.
    const again = await begin("anna").expect(200);
    await t.prisma.passkeyChallenge.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    const late = await post(t.app, "/api/auth/passkeys")
      .set("Cookie", `${cookie("anna")}; ${ticketOf(again)}`)
      .send({
        name: "X",
        credential: new PasskeyDevice(APP).register(again.body.challenge as string),
      });
    expect(late.body.code).toBe("PASSKEY_EXPIRED");
  });

  it("works only with a name and https, and not on an IP address", async () => {
    for (const address of ["http://hakerl.example.at", "https://192.168.1.5", "https://[::1]"]) {
      await setAddress(address);
      expect((await list("anna")).origin).toBeNull();
      expect((await begin("anna").expect(409)).body.code).toBe("PASSKEY_NEEDS_HTTPS");
      await post(t.app, "/api/auth/passkeys/login/options").expect(409);
      expect((await get(t.app, "/api/auth/options").expect(200)).body.passkeyOrigin).toBeNull();
    }
    await setAddress(APP);
    expect((await get(t.app, "/api/auth/options").expect(200)).body.passkeyOrigin).toBe(APP);
  });

  it("holds at most ten", async () => {
    await t.prisma.passkey.createMany({
      data: Array.from({ length: 10 }, (_, index) => ({
        userId: ids["anna"] ?? "",
        credentialId: `x${String(index)}`,
        publicKey: new Uint8Array([1]),
        counter: 0,
        transports: [],
        name: `P${String(index)}`,
      })),
    });
    expect((await begin("anna").expect(409)).body.code).toBe("TOO_MANY_PASSKEYS");
  });

  it("belongs to one person, and goes with the password only", async () => {
    const made = (await add("anna", new PasskeyDevice(APP))).body as PasskeyInfo;
    const path = `/api/auth/passkeys/${made.id}/delete`;
    expect((await list("fremd")).passkeys).toEqual([]);
    await post(t.app, path).set("Cookie", cookie("fremd")).send({ password: PASSWORD }).expect(404);
    await post(t.app, path).set("Cookie", cookie("anna")).send({ password: "falsch" }).expect(400);
    await post(t.app, path).set("Cookie", cookie("anna")).send({}).expect(400);
    await post(t.app, path).send({ password: PASSWORD }).expect(401);
    await get(t.app, "/api/auth/passkeys").expect(401);
    await post(t.app, "/api/auth/passkeys/options").send({ password: PASSWORD }).expect(401);
    expect((await list("anna")).passkeys).toHaveLength(1);
    await post(t.app, path).set("Cookie", cookie("anna")).send({ password: PASSWORD }).expect(204);
    expect((await list("anna")).passkeys).toEqual([]);
    expect(await t.prisma.auditEvent.count({ where: { kind: "PASSKEY_DELETED" } })).toBe(1);
  });
});

describe("signing in with a passkey (I13)", () => {
  it("opens a session, without a code also where a second factor is set up", async () => {
    const device = new PasskeyDevice(APP);
    await add("anna", device);
    await t.prisma.user.update({
      where: { id: ids["anna"] ?? "" },
      data: { totpEnabledAt: new Date(), totpSecretSealed: "v1.x" },
    });
    const { challenge, ticket, response: options } = await beginLogin();
    // It names no account and no passkey.
    expect(options.body.allowCredentials ?? []).toEqual([]);
    expect(options.body.userVerification).toBe("required");
    const response = await finish(ticket, device.signIn(challenge)).expect(200);
    expect(response.body.email).toBe("anna@example.com");
    const session = sessionCookie(response);
    await get(t.app, "/api/auth/me").set("Cookie", session).expect(200);
    expect((await list("anna")).passkeys[0]?.lastUsedAt).not.toBeNull();
    const signIns = (await get(t.app, "/api/auth/sign-ins").set("Cookie", session).expect(200))
      .body as SignInEntry[];
    expect(signIns[0]).toMatchObject({ kind: "LOGIN_SUCCEEDED", method: "PASSKEY" });
  });

  it("refuses what is unknown, unchecked, replayed or copied", async () => {
    const device = new PasskeyDevice(APP);
    device.counter = 5;
    await add("anna", device);
    expect((await signIn(new PasskeyDevice(APP))).status).toBe(401);

    device.verified = false;
    device.counter = 6;
    expect((await signIn(device)).body.code).toBe("PASSKEY_REFUSED");
    device.verified = true;
    const { challenge, ticket } = await beginLogin();
    const answer = device.signIn(challenge);
    await finish(ticket, answer).expect(200);
    // The same answer once more, and for another request.
    expect((await finish(ticket, answer)).body.code).toBe("PASSKEY_EXPIRED");
    expect((await finish((await beginLogin()).ticket, answer)).body.code).toBe("PASSKEY_REFUSED");
    // A copy that has not counted along.
    device.counter = 6;
    expect((await signIn(device)).body.code).toBe("PASSKEY_REFUSED");
    device.counter = 7;
    expect((await signIn(device)).status).toBe(200);
    const failed = await t.prisma.auditEvent.findMany({
      where: { kind: "LOGIN_FAILED" },
      select: { targetUserId: true, details: true },
      orderBy: { createdAt: "asc" },
    });
    expect(failed[0]).toEqual({
      targetUserId: null,
      details: { reason: "PASSKEY_UNKNOWN", method: "PASSKEY" },
    });
    expect(failed.at(-1)).toEqual({
      targetUserId: ids["anna"],
      details: { reason: "PASSKEY", method: "PASSKEY" },
    });
  });

  it("keeps blocked and locked accounts out", async () => {
    const device = new PasskeyDevice(APP);
    await add("anna", device);
    const where = { id: ids["anna"] ?? "" };
    await t.prisma.user.update({ where, data: { disabledAt: new Date() } });
    expect((await signIn(device)).body.code).toBe("ACCOUNT_DISABLED");
    await t.prisma.user.update({
      where,
      data: { disabledAt: null, lockedUntil: new Date(Date.now() + 60_000) },
    });
    expect((await signIn(device)).body.code).toBe("ACCOUNT_LOCKED");
  });

  it("ends when an admin resets the second factor or the password", async () => {
    const anna = ids["anna"] ?? "";
    const resets = [
      () => del(t.app, `/api/users/${anna}/two-factor`).set("Cookie", cookie("chef")),
      () =>
        post(t.app, `/api/users/${anna}/reset-password`)
          .set("Cookie", cookie("chef"))
          .send({ temporaryPassword: "ein-neues-passwort" }),
    ];
    for (const reset of resets) {
      cookies["anna"] = await t.login("anna@example.com");
      const device = new PasskeyDevice(APP);
      expect((await add("anna", device)).status).toBe(201);
      expect((await reset()).status).toBeLessThan(300);
      expect(await t.prisma.passkey.count()).toBe(0);
      expect((await signIn(device)).status).toBe(401);
    }
  });

  it("needs the header of the app, like every change", async () => {
    const response = await post(t.app, "/api/auth/passkeys/login/options").unset(
      "x-hakerl-request",
    );
    expect(response.status).toBe(403);
  });
});

import { AI_FUNCTIONS, dateInZone, zonedTimeToInstant } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// K6: the AI settings. The admin stores the API key (encrypted, never given out again),
// switches the AI on or off, sets model and price per function, the monthly budget and the
// daily limit. The owner of a project switches the AI off for it. Everybody can ask whether
// the AI is usable (spec 6.2).

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";

let t: TestApp;
let admin: string;
let member: string;
let stranger: string;
let memberId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  memberId = (await t.createUser({ email: "mitglied@example.com", name: "Max Steiner" })).id;
  await t.createUser({ email: "fremd@example.com", name: "Fremde Person" });
  admin = await t.login("admin@example.com");
  member = await t.login("mitglied@example.com");
  stranger = await t.login("fremd@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

/** Switches the AI on with a key, as an admin would. */
async function switchOn(): Promise<void> {
  await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
  await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);
}

/** Logs a call as the AI functions will, with a cost in US dollars. */
function logCall(userId: string | null, costUsd: number, createdAt = new Date()) {
  return t.prisma.aiCall.create({
    data: {
      userId,
      function: "SUMMARY",
      model: "claude-haiku-5-5",
      inputTokens: 1000,
      outputTokens: 100,
      costUsd,
      outcome: "OK",
      createdAt,
    },
  });
}

describe("AI settings (K6)", () => {
  it("are for admins only", async () => {
    await get(t.app, "/api/ai/settings").expect(401);
    for (const cookie of [member, stranger]) {
      await get(t.app, "/api/ai/settings").set("Cookie", cookie).expect(403);
      await put(t.app, "/api/ai/settings")
        .set("Cookie", cookie)
        .send({ enabled: true })
        .expect(403);
      await put(t.app, "/api/ai/settings/key")
        .set("Cookie", cookie)
        .send({ apiKey: KEY })
        .expect(403);
      await del(t.app, "/api/ai/settings/key").set("Cookie", cookie).expect(403);
    }
    // Nothing was stored by the refused requests.
    expect(await t.prisma.systemSetting.count()).toBe(0);
  });

  it("start with the values of the specification: off, no key, 20 dollars, 30 calls", async () => {
    const info = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    expect(info.body).toEqual({
      enabled: false,
      hasKey: false,
      keyHint: null,
      secretConfigured: true,
      monthlyBudgetUsd: 20,
      dailyLimit: 30,
      perMinuteLimit: 6,
      maxInputChars: 8000,
      allowImages: false,
      allowVoice: false,
      webSearch: { allowed: false, maxSearches: 3, pricePerThousandUsd: 10, domains: [] },
      models: {
        ELABORATE: "claude-sonnet-5-5",
        PROJECT: "claude-sonnet-5-5",
        SUMMARY: "claude-haiku-5-5",
        DAY_PLAN: "claude-haiku-5-5",
        SHRED: "claude-haiku-5-5",
        RISK: "claude-sonnet-5-5",
        TASKS_TEXT: "claude-sonnet-5-5",
        TASKS_IMAGE: "claude-sonnet-5-5",
        MERGE: "claude-sonnet-5-5",
        HANDOVER: "claude-sonnet-5-5",
        PROJECT_EXTEND: "claude-sonnet-5-5",
        PROJECT_STATUS: "claude-sonnet-5-5",
      },
      prices: {
        "claude-sonnet-5-5": { input: 2, output: 10 },
        "claude-haiku-5-5": { input: 0.1, output: 0.5 },
      },
      month: new Date().toISOString().slice(0, 7),
      spentUsd: 0,
      budgetState: "OK",
    });
  });

  it("stores the key encrypted and never gives it out again", async () => {
    const saved = await put(t.app, "/api/ai/settings/key")
      .set("Cookie", admin)
      .send({ apiKey: `  ${KEY} ` })
      .expect(200);
    expect(saved.body).toMatchObject({ hasKey: true, keyHint: "9f3a" });
    const read = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    for (const body of [saved.body, read.body]) {
      expect(JSON.stringify(body)).not.toContain(KEY);
      expect(JSON.stringify(body)).not.toContain("apiKeySealed");
    }

    // In the database: sealed (AES-256-GCM, "v1.<nonce>.<tag>.<data>"), nothing readable.
    const row = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "ai" } });
    const stored = row.value as { apiKeySealed: string; apiKeyHint: string };
    expect(stored.apiKeySealed).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.stringify(row.value)).not.toContain(KEY);
    expect(JSON.stringify(row.value)).not.toContain("sk-ant");
    expect(stored.apiKeyHint).toBe("9f3a");

    // A second key replaces the first; the same key is sealed differently every time.
    await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
    const again = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "ai" } });
    expect((again.value as { apiKeySealed: string }).apiKeySealed).not.toBe(stored.apiKeySealed);

    const removed = await del(t.app, "/api/ai/settings/key").set("Cookie", admin).expect(200);
    expect(removed.body).toMatchObject({ hasKey: false, keyHint: null });
    const gone = await t.prisma.systemSetting.findUniqueOrThrow({ where: { key: "ai" } });
    expect(gone.value).toMatchObject({ apiKeySealed: null, apiKeyHint: null });
  });

  it("refuses a key that is no key", async () => {
    for (const body of [
      { apiKey: "" },
      { apiKey: "kurz" },
      { apiKey: "mit leer zeichen im schluessel 123" },
      { apiKey: 12345 },
      {},
      { apiKey: KEY, more: 1 },
    ]) {
      const response = await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    // Nothing was stored by the refused requests.
    expect(await t.prisma.systemSetting.count()).toBe(0);
  });

  it("changes one value at a time and keeps the rest", async () => {
    await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
    const first = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ enabled: true, monthlyBudgetUsd: 12.5 })
      .expect(200);
    expect(first.body).toMatchObject({
      enabled: true,
      monthlyBudgetUsd: 12.5,
      dailyLimit: 30,
      hasKey: true,
    });
    const second = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ dailyLimit: 5, maxInputChars: 4000 })
      .expect(200);
    expect(second.body).toMatchObject({
      enabled: true,
      monthlyBudgetUsd: 12.5,
      dailyLimit: 5,
      maxInputChars: 4000,
      hasKey: true,
      keyHint: "9f3a",
    });
  });

  it("takes another model only together with its price", async () => {
    const models = {
      ELABORATE: "claude-opus-5-5",
      PROJECT: "claude-sonnet-5-5",
      SUMMARY: "claude-haiku-5-5",
      DAY_PLAN: "claude-haiku-5-5",
    };
    const refused = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ models })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "AI_PRICE_MISSING", models: ["claude-opus-5-5"] });
    // Nothing was changed by the refused request.
    const unchanged = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    expect(unchanged.body.models.ELABORATE).toBe("claude-sonnet-5-5");

    const prices = {
      "claude-opus-5-5": { input: 4, output: 20 },
      "claude-sonnet-5-5": { input: 2, output: 10 },
      "claude-haiku-5-5": { input: 0.1, output: 0.5 },
    };
    const saved = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ models, prices })
      .expect(200);
    expect(saved.body).toMatchObject({ models, prices });

    // A price that a model in use needs cannot be removed.
    const removed = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ prices: { "claude-sonnet-5-5": { input: 2, output: 10 } } })
      .expect(400);
    expect(removed.body.code).toBe("AI_PRICE_MISSING");
    expect([...removed.body.models].sort()).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
  });

  it("takes a model for every function of the list, the newest ones too", async () => {
    const models = Object.fromEntries(AI_FUNCTIONS.map((fn) => [fn, "claude-haiku-5-5"]));
    const saved = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ models })
      .expect(200);
    expect(saved.body.models).toEqual(models);
  });

  it("lets the admin allow the web search and set its limits (K10)", async () => {
    const web = (body: object, cookie = admin) =>
      put(t.app, "/api/ai/settings").set("Cookie", cookie).send({ webSearch: body });
    expect((await web({ allowed: true }).expect(200)).body.webSearch).toEqual({
      allowed: true,
      maxSearches: 3,
      pricePerThousandUsd: 10,
      domains: [],
    });
    // One field at a time; the others stay.
    const domains = ["learn.microsoft.com", "help.ui.com/hc/de"];
    expect((await web({ domains, maxSearches: 5 }).expect(200)).body.webSearch).toEqual({
      allowed: true,
      maxSearches: 5,
      pricePerThousandUsd: 10,
      domains,
    });
    expect(
      (await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body,
    ).toMatchObject({ webSearch: true });
    await web({ allowed: false }, member).expect(403);
    for (const body of [
      { maxSearches: 0 },
      { maxSearches: 11 },
      { pricePerThousandUsd: -1 },
      { domains: ["https://learn.microsoft.com"] },
      { domains: ["*.microsoft.com"] },
      { domains: ["Microsoft"] },
      { domains: Array.from({ length: 101 }, (_, index) => `seite${String(index)}.example`) },
      { more: 1 },
    ]) {
      const response = await web(body);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
  });

  it("refuses values that make no sense", async () => {
    for (const body of [
      { monthlyBudgetUsd: -1 },
      { monthlyBudgetUsd: "20" },
      { dailyLimit: 0 },
      { maxInputChars: 10 },
      { enabled: "ja" },
      { models: { ELABORATE: "x" } },
      { prices: { "claude-sonnet-5-5": { input: -1, output: 1 } } },
      { apiKey: KEY },
    ]) {
      const response = await put(t.app, "/api/ai/settings").set("Cookie", admin).send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("lets the admin allow images and speech input; every user's status says so (K12, K13)", async () => {
    const changed = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ allowImages: true, allowVoice: true })
      .expect(200);
    expect(changed.body).toMatchObject({ allowImages: true, allowVoice: true, enabled: false });
    expect(
      (await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body,
    ).toMatchObject({ images: true, voice: true });
    await put(t.app, "/api/ai/settings")
      .set("Cookie", member)
      .send({ allowImages: false })
      .expect(403);
    await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ allowVoice: "ja" })
      .expect(400);
    expect((await get(t.app, "/api/ai/settings").set("Cookie", admin)).body).toMatchObject({
      allowImages: true,
      allowVoice: true,
    });
  });

  it("shows what the month has cost and how it stands against the budget", async () => {
    const lastMonth = new Date();
    lastMonth.setUTCDate(0);
    await logCall(memberId, 9.5, lastMonth);
    await logCall(memberId, 10.25);
    await logCall(null, 5.75);
    const warning = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    // 16 of 20 dollars: 80 %.
    expect(warning.body).toMatchObject({ spentUsd: 16, budgetState: "WARNING" });
    await logCall(memberId, 4);
    const reached = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    expect(reached.body).toMatchObject({ spentUsd: 20, budgetState: "REACHED" });
    // A higher budget opens the month again.
    const raised = await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ monthlyBudgetUsd: 50 })
      .expect(200);
    expect(raised.body).toMatchObject({ spentUsd: 20, budgetState: "OK" });
  });
});

describe("whether the AI can be used (K6, spec 6.2)", () => {
  it("needs a sign-in", async () => {
    await get(t.app, "/api/ai/status").expect(401);
  });

  it("is off without a key and without the switch, for everybody", async () => {
    const off = {
      available: false,
      blockedBy: "OFF",
      remainingToday: 30,
      images: false,
      voice: false,
      webSearch: false,
    };
    expect((await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body).toEqual(
      off,
    );
    // A key alone is not enough …
    await put(t.app, "/api/ai/settings/key").set("Cookie", admin).send({ apiKey: KEY }).expect(200);
    expect((await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body).toEqual(
      off,
    );
    // … and the switch alone neither.
    await del(t.app, "/api/ai/settings/key").set("Cookie", admin).expect(200);
    await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ enabled: true }).expect(200);
    expect((await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body).toEqual(
      off,
    );
    expect((await get(t.app, "/api/ai/status").set("Cookie", admin).expect(200)).body).toEqual(off);
  });

  it("is on with key and switch, and says nothing about the key", async () => {
    await switchOn();
    const status = await get(t.app, "/api/ai/status").set("Cookie", member).expect(200);
    expect(status.body).toEqual({
      available: true,
      blockedBy: null,
      remainingToday: 30,
      images: false,
      voice: false,
      webSearch: false,
    });
  });

  it("is blocked for everybody once the budget of the month is reached", async () => {
    await switchOn();
    await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ monthlyBudgetUsd: 1 })
      .expect(200);
    await logCall(memberId, 0.999999);
    expect(
      (await get(t.app, "/api/ai/status").set("Cookie", stranger).expect(200)).body,
    ).toMatchObject({ available: true });
    await logCall(memberId, 0.000001);
    for (const cookie of [member, stranger, admin]) {
      const status = await get(t.app, "/api/ai/status").set("Cookie", cookie).expect(200);
      expect(status.body).toMatchObject({ available: false, blockedBy: "BUDGET" });
    }
    // The cost of last month does not count.
    await t.prisma.aiCall.deleteMany();
    const lastMonth = new Date();
    lastMonth.setUTCDate(0);
    await logCall(memberId, 500, lastMonth);
    expect(
      (await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body,
    ).toMatchObject({
      available: true,
    });
  });

  it("counts the daily limit per user and per day on the user's own clocks", async () => {
    await switchOn();
    await put(t.app, "/api/ai/settings").set("Cookie", admin).send({ dailyLimit: 3 }).expect(200);
    await t.prisma.user.update({
      where: { id: memberId },
      data: { timezone: "Pacific/Auckland" },
    });
    // The last second of yesterday in Auckland does not count for today; the first of today does.
    const zone = "Pacific/Auckland";
    const dayStart = zonedTimeToInstant(dateInZone(new Date(), zone), "00:00", zone);
    await logCall(memberId, 0.001, new Date(dayStart.getTime() - 1000));
    await logCall(memberId, 0.001, dayStart);
    await logCall(memberId, 0.001);
    const left = await get(t.app, "/api/ai/status").set("Cookie", member).expect(200);
    expect(left.body).toEqual({
      available: true,
      blockedBy: null,
      remainingToday: 1,
      images: false,
      voice: false,
      webSearch: false,
    });

    await logCall(memberId, 0.001);
    const used = await get(t.app, "/api/ai/status").set("Cookie", member).expect(200);
    expect(used.body).toEqual({
      available: false,
      blockedBy: "DAILY_LIMIT",
      remainingToday: 0,
      images: false,
      voice: false,
      webSearch: false,
    });
    // Somebody else still has their own calls.
    const other = await get(t.app, "/api/ai/status").set("Cookie", stranger).expect(200);
    expect(other.body).toEqual({
      available: true,
      blockedBy: null,
      remainingToday: 3,
      images: false,
      voice: false,
      webSearch: false,
    });
  });
});

describe("the AI switch of a project (K6)", () => {
  async function project(cookie: string, visibility = "PRIVATE"): Promise<string> {
    const created = await post(t.app, "/api/projects")
      .set("Cookie", cookie)
      .send({ name: "Kunden-Onboarding", visibility })
      .expect(201);
    return (created.body as { id: string }).id;
  }

  it("is on at first and is changed by the owner", async () => {
    await switchOn();
    const id = await project(member);
    const before = await get(t.app, `/api/projects/${id}/ai`).set("Cookie", member).expect(200);
    expect(before.body).toEqual({ enabled: true, canChange: true });
    expect(
      (await get(t.app, `/api/ai/status?projectId=${id}`).set("Cookie", member).expect(200)).body,
    ).toMatchObject({ available: true });

    const off = await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", member)
      .send({ enabled: false })
      .expect(200);
    expect(off.body).toEqual({ enabled: false, canChange: true });
    const status = await get(t.app, `/api/ai/status?projectId=${id}`)
      .set("Cookie", member)
      .expect(200);
    expect(status.body).toEqual({
      available: false,
      blockedBy: "PROJECT_OFF",
      remainingToday: 30,
      images: false,
      voice: false,
      webSearch: false,
    });
    // Outside the project the AI stays usable.
    expect(
      (await get(t.app, "/api/ai/status").set("Cookie", member).expect(200)).body,
    ).toMatchObject({
      available: true,
    });

    await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", member)
      .send({ enabled: true })
      .expect(200);
    expect(
      (await get(t.app, `/api/ai/status?projectId=${id}`).set("Cookie", member).expect(200)).body,
    ).toMatchObject({ available: true });
  });

  it("stays off while the AI is off for the installation, whatever the project says", async () => {
    const id = await project(member);
    const status = await get(t.app, `/api/ai/status?projectId=${id}`)
      .set("Cookie", member)
      .expect(200);
    expect(status.body).toMatchObject({ available: false, blockedBy: "OFF" });
  });

  it("is hidden from people without access to the project", async () => {
    const id = await project(member);
    await get(t.app, `/api/projects/${id}/ai`).expect(401);
    await get(t.app, `/api/projects/${id}/ai`).set("Cookie", stranger).expect(404);
    await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", stranger)
      .send({ enabled: false })
      .expect(404);
    await get(t.app, `/api/ai/status?projectId=${id}`).set("Cookie", stranger).expect(404);
    // Also from an admin who was not given access: a private project stays private.
    await get(t.app, `/api/projects/${id}/ai`).set("Cookie", admin).expect(404);
    await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", admin)
      .send({ enabled: false })
      .expect(404);
    await get(t.app, "/api/ai/status?projectId=kein-projekt").set("Cookie", member).expect(400);
    expect((await t.prisma.project.findUniqueOrThrow({ where: { id } })).aiEnabled).toBe(true);
  });

  it("is not changed by somebody who only edits the project, but by an admin who does", async () => {
    const id = await project(member, "TEAM");
    // "Fremde Person" may edit a project that is open to everybody, but does not own it.
    const seen = await get(t.app, `/api/projects/${id}/ai`).set("Cookie", stranger).expect(200);
    expect(seen.body).toEqual({ enabled: true, canChange: false });
    const refused = await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", stranger)
      .send({ enabled: false })
      .expect(403);
    expect(refused.body.code).toBe("FORBIDDEN");
    expect((await t.prisma.project.findUniqueOrThrow({ where: { id } })).aiEnabled).toBe(true);

    expect(
      (await get(t.app, `/api/projects/${id}/ai`).set("Cookie", admin).expect(200)).body,
    ).toEqual({
      enabled: true,
      canChange: true,
    });
    await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", admin)
      .send({ enabled: false })
      .expect(200);
    expect((await t.prisma.project.findUniqueOrThrow({ where: { id } })).aiEnabled).toBe(false);
  });

  it("cannot be changed in an archived project", async () => {
    const id = await project(member);
    await post(t.app, `/api/projects/${id}/archive`).set("Cookie", member).expect(200);
    const seen = await get(t.app, `/api/projects/${id}/ai`).set("Cookie", member).expect(200);
    expect(seen.body).toEqual({ enabled: true, canChange: false });
    const refused = await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", member)
      .send({ enabled: false })
      .expect(409);
    expect(refused.body.code).toBe("PROJECT_ARCHIVED");
  });

  it("refuses anything but a clear yes or no", async () => {
    const id = await project(member);
    for (const body of [{}, { enabled: "nein" }, { enabled: false, more: 1 }]) {
      await put(t.app, `/api/projects/${id}/ai`).set("Cookie", member).send(body).expect(400);
    }
  });
});

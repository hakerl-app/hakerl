import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, get, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// K6 on a server without APP_SECRET: everything runs, but no API key can be stored, because
// there would be nothing to encrypt it with (rules "Sicherheit").

let t: TestApp;
let admin: string;

beforeAll(async () => {
  delete process.env["APP_SECRET"];
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" });
  admin = await t.login("admin@example.com");
});

afterAll(async () => {
  await t.close();
});

describe("AI settings without APP_SECRET (K6)", () => {
  it("say so, and refuse to store a key", async () => {
    const info = await get(t.app, "/api/ai/settings").set("Cookie", admin).expect(200);
    expect(info.body).toMatchObject({ secretConfigured: false, hasKey: false });

    const refused = await put(t.app, "/api/ai/settings/key")
      .set("Cookie", admin)
      .send({ apiKey: "sk-ant-api03-nur-ein-testschluessel-9f3a" })
      .expect(409);
    expect(refused.body.code).toBe("AI_SECRET_MISSING");
    expect(JSON.stringify(refused.body)).not.toContain("sk-ant");
    // Nothing of the key reached the database, not even its last characters.
    expect(await t.prisma.systemSetting.count()).toBe(0);

    // The other settings can still be changed; the AI stays off without a key.
    await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ enabled: true, dailyLimit: 10 })
      .expect(200);
    const status = await get(t.app, "/api/ai/status").set("Cookie", admin).expect(200);
    expect(status.body).toEqual({
      available: false,
      blockedBy: "OFF",
      remainingToday: 10,
      images: false,
      voice: false,
      webSearch: false,
    });
  });
});

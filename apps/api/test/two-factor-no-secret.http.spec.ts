import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestApp, get, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Without APP_SECRET no second factor can be stored (I4): the app says so instead of keeping
// the secret of an authenticator app unencrypted.

let t: TestApp;

beforeAll(async () => {
  delete process.env["APP_SECRET"];
  t = await createTestApp();
  await resetDatabase(t.prisma);
});

afterAll(async () => {
  await t.close();
});

describe("two-factor sign-in without APP_SECRET", () => {
  it("cannot be set up, and says why", async () => {
    await t.createUser({ email: "max@example.com", name: "Max Steiner" });
    const cookie = await t.login("max@example.com");
    const status = await get(t.app, "/api/auth/two-factor").set("Cookie", cookie).expect(200);
    expect(status.body).toMatchObject({ enabled: false, available: false });
    const refused = await post(t.app, "/api/auth/two-factor/setup")
      .set("Cookie", cookie)
      .send({})
      .expect(409);
    expect(refused.body).toMatchObject({ code: "SECRET_MISSING" });
    const row = await t.prisma.user.findFirstOrThrow({ where: { email: "max@example.com" } });
    expect(row.totpPendingSealed).toBeNull();
  });
});

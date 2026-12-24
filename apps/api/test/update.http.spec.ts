import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { UpdateInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { isNewer } from "../src/system/update.service.js";
import { APP_VERSION } from "../src/system/version.js";
import { createTestApp, get, PASSWORD, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Updates from the app (I10): the API leaves a request for the service on the host and reads
// what it says. The folder stands in for the one docker-compose.yml mounts.

const NEXT = "99.1.0";

let t: TestApp;
let dir: string;
let admin: string;
let member: string;

/** What scripts/updater.sh writes. */
async function status(values: Record<string, string> = {}): Promise<void> {
  const all = {
    format: "1",
    state: "idle",
    step: "",
    error: "",
    updatedAt: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    checkedAt: "2026-12-24T05:40:00Z",
    startedAt: "",
    finishedAt: "",
    current: APP_VERSION,
    available: NEXT,
    from: "",
    to: "",
    ...values,
  };
  const lines = Object.entries(all).map(([key, value]) => `${key}=${value}\n`);
  await writeFile(join(dir, "status", "status"), lines.join(""));
}
const requests = () => readdir(join(dir, "requests"));
const info = async (cookie = admin) =>
  (await get(t.app, "/api/system/update").set("Cookie", cookie).expect(200)).body as UpdateInfo;
const start = (body: object, cookie = admin) =>
  post(t.app, "/api/system/update").set("Cookie", cookie).send(body);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "hakerl-test-update-"));
  process.env["UPDATE_DIR"] = dir;
  process.env["LOGIN_RATE_LIMIT"] = "1000";
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await rm(join(dir, "requests"), { recursive: true, force: true });
  await rm(join(dir, "status"), { recursive: true, force: true });
  await mkdir(join(dir, "requests"));
  await mkdir(join(dir, "status"));
  await writeFile(join(dir, "status", "changelog.md"), `## ${NEXT} – 24. Dezember 2026\n\n- Neu\n`);
  await t.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" });
  await t.createUser({ email: "max@example.com", name: "Max Steiner" });
  admin = await t.login("anna@example.com");
  member = await t.login("max@example.com");
});

afterAll(async () => {
  await t.close();
  delete process.env["UPDATE_DIR"];
  delete process.env["LOGIN_RATE_LIMIT"];
  await rm(dir, { recursive: true, force: true });
});

describe("Update aus der App (I10)", () => {
  it("is for admins only", async () => {
    await status();
    await get(t.app, "/api/system/update").expect(401);
    await get(t.app, "/api/system/update").set("Cookie", member).expect(403);
    await post(t.app, "/api/system/update/check").set("Cookie", member).expect(403);
    await start({ version: NEXT, password: PASSWORD }, member).expect(403);
    expect(await requests()).toEqual([]);
  });

  it("only names the version while the service is not set up", async () => {
    expect(await info()).toMatchObject({
      configured: false,
      version: APP_VERSION,
      available: null,
      state: "idle",
    });
    const refused = await post(t.app, "/api/system/update/check").set("Cookie", admin).expect(409);
    expect(refused.body).toMatchObject({ code: "UPDATE_NOT_SET_UP" });
    await start({ version: NEXT, password: PASSWORD }).expect(409);
    // A status nobody can read is none.
    await writeFile(join(dir, "status", "status"), "format=2\nstate=idle\n");
    expect((await info()).configured).toBe(false);
  });

  it("shows the new version and what is new, and never an older one", async () => {
    await status();
    expect(await info()).toMatchObject({
      configured: true,
      available: NEXT,
      changelog: `## ${NEXT} – 24. Dezember 2026\n\n- Neu`,
      checkedAt: "2026-12-24T05:40:00Z",
    });
    for (const available of [APP_VERSION, "0.9.0", "kaputt"]) {
      await status({ available });
      expect(await info()).toMatchObject({ available: null, changelog: "" });
    }
  });

  it("leaves a request to check, once the service answers it is gone", async () => {
    await status();
    const asked = await post(t.app, "/api/system/update/check").set("Cookie", admin).expect(200);
    expect(asked.body).toMatchObject({ state: "checking" });
    expect(await requests()).toEqual(["check"]);
    // Nobody took it for longer than two minutes: the service does not run.
    const old = new Date(Date.now() - 3 * 60 * 1000);
    await utimes(join(dir, "requests", "check"), old, old);
    expect(await info()).toMatchObject({ state: "failed", error: "NO_ANSWER" });
    // Asked again, the time starts anew.
    await post(t.app, "/api/system/update/check").set("Cookie", admin).expect(200);
    expect(await info()).toMatchObject({ state: "checking", error: null });
  });

  it("starts an update only with the password and the version that waits", async () => {
    await status();
    const wrong = await start({ version: NEXT, password: "falsch-falsch-1" }).expect(400);
    expect(wrong.body).toMatchObject({ code: "WRONG_PASSWORD" });
    const other = await start({ version: "99.0.0", password: PASSWORD }).expect(409);
    expect(other.body).toMatchObject({ code: "UPDATE_NOT_AVAILABLE" });
    await start({ version: "main; reboot", password: PASSWORD }).expect(400);
    await start({ version: NEXT }).expect(400);
    expect(await requests()).toEqual([]);

    const started = await start({ version: NEXT, password: PASSWORD }).expect(200);
    expect(started.body).toMatchObject({ state: "requested" });
    expect(await requests()).toEqual(["update"]);
    const twice = await start({ version: NEXT, password: PASSWORD }).expect(409);
    expect(twice.body).toMatchObject({ code: "UPDATE_RUNNING" });
    const entries = await t.prisma.auditEvent.findMany({ where: { kind: "SYSTEM_SETTINGS" } });
    expect(entries.map((entry) => entry.details)).toEqual([{ area: "update", version: NEXT }]);
  });

  it("asks for the code where there is a second factor", async () => {
    await status();
    await t.prisma.user.update({
      where: { email: "anna@example.com" },
      data: { totpEnabledAt: new Date(), totpSecretSealed: "x" },
    });
    const missing = await start({ version: NEXT, password: PASSWORD }).expect(400);
    expect(missing.body).toMatchObject({ code: "INVALID_CODE" });
    expect(await requests()).toEqual([]);
  });

  it("tells how far the update is and how it ended", async () => {
    await status({ state: "running", step: "backup", from: APP_VERSION, to: NEXT });
    expect(await info()).toMatchObject({ state: "running", step: "backup", to: NEXT });
    await start({ version: NEXT, password: PASSWORD }).expect(409);
    // Silent for hours: the server was switched off in the middle of it.
    await status({ state: "running", step: "backup", updatedAt: "2026-01-01T00:00:00Z" });
    expect(await info()).toMatchObject({ state: "failed", error: "INTERRUPTED", step: null });
    await status({ state: "failed", error: "ROLLED_BACK", from: APP_VERSION, to: NEXT });
    expect(await info()).toMatchObject({ state: "failed", error: "ROLLED_BACK", available: NEXT });
    await status({ state: "done", available: "", from: "1.0.0", to: APP_VERSION });
    expect(await info()).toMatchObject({ state: "done", to: APP_VERSION, available: null });
  });

  it("compares versions by their numbers", () => {
    expect(isNewer("1.10.0", "1.9.9")).toBe(true);
    expect(isNewer("1.9.0", "1.10.0")).toBe(false);
    expect(isNewer("1.10.0", "1.10.0")).toBe(false);
    expect(isNewer("2.0.0", "1.99.99")).toBe(true);
  });
});

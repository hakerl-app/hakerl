import { execFileSync, spawnSync } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { BackupInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { sentenceOf } from "../src/channels/texts.js";
import { BackupService } from "../src/system/backup.service.js";
import { createTestApp, get, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The watch over the backups (I11): scripts/backup.sh leaves a small file, the API reads it.

const SCRIPT = fileURLToPath(new URL("../../../scripts/backup.sh", import.meta.url));

let t: TestApp;
let dir: string;
let watch: BackupService;
let admin: string;
let member: string;
const ids: Record<string, string> = {};

const NOW = new Date("2026-12-23T12:00:00.000Z");
const FRESH = "2026-12-23T02:15:09Z";
const STALE = "2026-12-21T02:15:09Z";

async function ran(result: "ok" | "failed", goodAt: string, goodBytes = "2048"): Promise<void> {
  const ranAt = result === "ok" ? goodAt : FRESH;
  await writeFile(
    join(dir, "status", "backup"),
    `format=1\nresult=${result}\nranAt=${ranAt}\ngoodAt=${goodAt}\ngoodBytes=${goodBytes}\n`,
  );
}
const told = () =>
  t.prisma.notification.findMany({
    where: { type: "BACKUP_PROBLEM" },
    select: { userId: true, title: true },
    orderBy: { createdAt: "asc" },
  });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "hakerl-test-backup-"));
  process.env["UPDATE_DIR"] = dir;
  process.env["LOGIN_RATE_LIMIT"] = "1000";
  t = await createTestApp();
  watch = t.app.get(BackupService);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  await rm(join(dir, "status"), { recursive: true, force: true });
  await mkdir(join(dir, "status"));
  ids["anna"] = (
    await t.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" })
  ).id;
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

describe("Wächter für die Sicherung (I11)", () => {
  it("is for admins only", async () => {
    await get(t.app, "/api/system/backup").expect(401);
    await get(t.app, "/api/system/backup").set("Cookie", member).expect(403);
    const { body } = await get(t.app, "/api/system/backup").set("Cookie", admin).expect(200);
    expect(body as BackupInfo).toEqual({
      state: "NEVER",
      ranAt: null,
      goodAt: null,
      goodBytes: null,
    });
  });

  it("tells nobody while no backup was ever seen, or the last one is fresh", async () => {
    await watch.watch(NOW);
    await ran("ok", FRESH);
    expect(await watch.info(NOW)).toEqual({
      state: "OK",
      ranAt: FRESH,
      goodAt: FRESH,
      goodBytes: 2048,
    });
    await watch.watch(NOW);
    expect(await told()).toEqual([]);
  });

  it("tells the admins once a day when the last good one is older than 36 hours", async () => {
    await ran("ok", STALE);
    // 36 hours to the minute are still fine.
    expect((await watch.info(new Date("2026-12-22T14:15:09.000Z"))).state).toBe("OK");
    expect((await watch.info(new Date("2026-12-22T14:15:10.000Z"))).state).toBe("OLD");
    await watch.watch(NOW);
    await watch.watch(new Date("2026-12-23T20:00:00.000Z"));
    expect(await told()).toEqual([{ userId: ids["anna"], title: STALE }]);
    await watch.watch(new Date("2026-12-24T12:00:00.000Z"));
    expect(await told()).toHaveLength(2);
  });

  it("tells them when the last run failed, also with a fresh good one before it", async () => {
    await ran("failed", "2026-12-23T01:00:00Z");
    expect((await watch.info(NOW)).state).toBe("FAILED");
    await watch.watch(NOW);
    expect(await told()).toHaveLength(1);
  });

  it("knows a first run that failed, and ignores a file it cannot read", async () => {
    await ran("failed", "", "");
    expect(await watch.info(NOW)).toEqual({
      state: "FAILED",
      ranAt: FRESH,
      goodAt: null,
      goodBytes: null,
    });
    await watch.watch(NOW);
    expect(await told()).toEqual([{ userId: ids["anna"], title: "never" }]);
    await writeFile(join(dir, "status", "backup"), "format=2\nresult=ok\n");
    expect((await watch.info(NOW)).state).toBe("NEVER");
  });

  it("says it in one sentence", () => {
    const say = (title: string, language: "de" | "en") =>
      sentenceOf({ type: "BACKUP_PROBLEM", title, actorName: null }, language);
    // Shortly before midnight in UTC it is the next day in Vienna.
    expect(say("2026-12-20T23:15:09Z", "de")).toBe(
      "Sicherung prüfen: Die letzte gute ist vom 21. Dezember 2026",
    );
    expect(say("never", "de")).toBe("Sicherung prüfen: Es gibt noch keine gute Sicherung");
    expect(say("never", "en")).toBe("Check the backup: there is no good one yet");
  });
});

describe("scripts/backup.sh leaves the record (I11)", () => {
  // The real script with a stand-in for docker: what counts here is the file it leaves.
  let home: string;
  const run = (docker: string) => {
    execFileSync("bash", ["-c", `cat > "${home}/bin/docker" && chmod 755 "${home}/bin/docker"`], {
      input: `#!/usr/bin/env bash\n${docker}\n`,
    });
    return spawnSync("bash", [join(home, "scripts/backup.sh")], {
      env: { ...process.env, PATH: `${home}/bin:${process.env["PATH"] ?? ""}` },
      encoding: "utf8",
    });
  };
  const record = async () => {
    const text = await readFile(join(home, "update/status/backup"), "utf8");
    return Object.fromEntries(
      text
        .trim()
        .split("\n")
        .map((line) => line.split("=")),
    ) as Record<string, string>;
  };
  const WORKS = `case "$*" in
    *"--services"*) echo db ;;
    *pg_dump*) echo dump ;;
    *pg_restore*) cat >/dev/null ;;
    *"run --rm"*) tar -cf - -T /dev/null ;;
    *) echo 1 ;;
  esac`;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "hakerl-test-script-"));
    await mkdir(join(home, "scripts"));
    await mkdir(join(home, "bin"));
    await cp(SCRIPT, join(home, "scripts/backup.sh"));
    await writeFile(join(home, "docker-compose.yml"), "");
    await writeFile(join(home, ".env"), "APP_SECRET=probe\n");
    return () => rm(home, { recursive: true, force: true });
  });

  it("after a good run, and keeps the last good one after a failed run", async () => {
    const good = run(WORKS);
    expect(good.stderr).toBe("");
    expect(good.status).toBe(0);
    const first = await record();
    expect(first).toMatchObject({ format: "1", result: "ok" });
    expect(first["goodAt"]).toBe(first["ranAt"]);
    expect(Number(first["goodBytes"])).toBeGreaterThan(0);
    // The container reads it as another user.
    expect((await stat(join(home, "update/status/backup"))).mode & 0o777).toBe(0o644);
    expect((await stat(join(home, "update/status"))).mode & 0o777).toBe(0o755);

    expect(run(`case "$*" in *"--services"*) echo db ;; *) exit 1 ;; esac`).status).toBe(1);
    expect(await record()).toMatchObject({
      result: "failed",
      goodAt: first["goodAt"],
      goodBytes: first["goodBytes"],
    });
  });

  it("and still makes the backup where the record cannot be written", async () => {
    await writeFile(join(home, "update"), "no folder");
    await chmod(join(home, "update"), 0o444);
    const result = run(WORKS);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Sicherung fertig:");
  });
});

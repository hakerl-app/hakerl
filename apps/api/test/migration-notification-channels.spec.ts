import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { quoteIdent, withDatabase } from "./database-url.js";

// Phase 9, the migration of the switches per channel: an installation of version 1.2.0 keeps
// what its users had chosen. Applied by hand, file by file, to a database of its own.

const CHANNELS = "20261129230000_notification_channels";
const folder = fileURLToPath(new URL("../prisma/migrations/", import.meta.url));
const templateUrl = inject("testDatabaseUrl");
const name = `hakerl_test_migration_${String(process.pid)}`;
let admin: pg.Client;
let db: pg.Client;

/** Runs the migration files whose folder name passes the filter, in order. */
async function migrate(filter: (migration: string) => boolean): Promise<void> {
  const migrations = (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const migration of migrations.filter(filter)) {
    await db.query(await readFile(`${folder}${migration}/migration.sql`, "utf8"));
  }
}

beforeAll(async () => {
  admin = new pg.Client({ connectionString: withDatabase(templateUrl, "postgres") });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${quoteIdent(name)}`);
  db = new pg.Client({ connectionString: withDatabase(templateUrl, name) });
  await db.connect();
  // Making a database takes a while when the other test files run at the same time.
}, 60_000);

afterAll(async () => {
  await db.end();
  await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
  await admin.end();
}, 60_000);

describe("the migration to switches per channel (D4, D5, D10)", () => {
  it("takes push from the app, starts e-mail off and Teams on, and keeps every row", async () => {
    await migrate((migration) => migration < CHANNELS);
    const user = "018f0000-0000-7000-8000-000000000001";
    await db.query(
      `INSERT INTO users (id, email, name, initials, password_hash, updated_at)
       VALUES ($1, 'max@example.com', 'Max Steiner', 'MS', 'x', now())`,
      [user],
    );
    await db.query(
      `INSERT INTO notification_settings (user_id, type, in_app)
       VALUES ($1, 'ASSIGNED', false), ($1, 'COMMENT', true)`,
      [user],
    );
    await migrate((migration) => migration === CHANNELS);

    const { rows } = await db.query<{
      type: string;
      in_app: boolean;
      email: boolean;
      push: boolean;
      teams: boolean;
    }>("SELECT type, in_app, email, push, teams FROM notification_settings ORDER BY type");
    expect(rows).toEqual([
      { type: "ASSIGNED", in_app: false, email: false, push: false, teams: true },
      { type: "COMMENT", in_app: true, email: false, push: true, teams: true },
    ]);
    const mode = await db.query<{ email_mode: string; digest_sent_on: Date | null }>(
      "SELECT email_mode, digest_sent_on FROM users",
    );
    expect(mode.rows).toEqual([{ email_mode: "INSTANT", digest_sent_on: null }]);
  }, 60_000);
});

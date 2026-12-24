// Vitest global setup: runs once in the main process before any worker starts.
//
// Strategy: one PostgreSQL database per Vitest worker, cloned from a migrated template.
//   1. `prisma migrate deploy` brings the template database (TEST_DATABASE_URL) up to date.
//   2. Worker databases left over from an earlier run are dropped (their schema may be stale).
//   3. Each worker clones its own database from the template on first use (setup-database.ts).
// Test files in different workers therefore never see each other's rows. Inside one worker,
// test files run one after another and call resetDatabase() in beforeEach.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import pg from "pg";
import type { TestProject } from "vitest/node";

import { databaseName, quoteIdent, withDatabase } from "./database-url.js";

const DEFAULT_TEST_DATABASE_URL = "postgresql://hakerl:hakerl@localhost:5432/hakerl_test";

declare module "vitest" {
  export interface ProvidedContext {
    /** URL of the migrated template database; workers derive their own database name from it. */
    testDatabaseUrl: string;
  }
}

async function dropWorkerDatabases(templateUrl: string): Promise<void> {
  const template = databaseName(templateUrl);
  const admin = new pg.Client({ connectionString: withDatabase(templateUrl, "postgres") });
  await admin.connect();
  try {
    const { rows } = await admin.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datname ~ $1",
      [`^${template.replace(/[^a-zA-Z0-9_]/g, "\\$&")}_w[0-9]+$`],
    );
    for (const { datname } of rows) {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(datname)} WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const templateUrl = process.env["TEST_DATABASE_URL"] ?? DEFAULT_TEST_DATABASE_URL;
  const template = databaseName(templateUrl);
  if (!template.includes("test")) {
    throw new Error(
      `Refusing to run tests against database "${template}" (the name must contain "test")`,
    );
  }

  // Migrate the template with the real migration files (same command as production).
  const packageRoot = fileURLToPath(new URL("..", import.meta.url));
  const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
  try {
    execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
      cwd: packageRoot,
      env: { ...process.env, DATABASE_URL: templateUrl },
      stdio: "pipe",
    });
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: Buffer; stderr?: Buffer };
    const output = `${stdout?.toString() ?? ""}${stderr?.toString() ?? ""}`;
    throw new Error(
      `prisma migrate deploy failed for the test database ${template}. Is PostgreSQL running ` +
        `(see docs/ENTWICKLUNG.md)?\n${output}`,
      { cause: error },
    );
  }

  await dropWorkerDatabases(templateUrl);
  project.provide("testDatabaseUrl", templateUrl);

  // Teardown: drop the worker databases again, keep the template for the next run.
  return () => dropWorkerDatabases(templateUrl);
}

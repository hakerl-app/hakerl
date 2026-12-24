// Vitest setup file: runs inside each worker before every test file.
// Points DATABASE_URL at the database that belongs to this worker and clones it from the
// migrated template on first use (see global-setup.ts).
import { tmpdir } from "node:os";
import { join } from "node:path";

import pg from "pg";
import { inject } from "vitest";

import { databaseName, quoteIdent, withDatabase } from "./database-url.js";

const poolId = process.env["VITEST_POOL_ID"];
if (!poolId) {
  throw new Error("VITEST_POOL_ID is not set; database tests must run through Vitest");
}

const templateUrl = inject("testDatabaseUrl");
const template = databaseName(templateUrl);
const workerDatabase = `${template}_w${poolId}`;

const admin = new pg.Client({ connectionString: withDatabase(templateUrl, "postgres") });
await admin.connect();
try {
  const existing = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [
    workerDatabase,
  ]);
  if (existing.rowCount === 0) {
    await admin.query(
      `CREATE DATABASE ${quoteIdent(workerDatabase)} TEMPLATE ${quoteIdent(template)}`,
    );
  }
} finally {
  await admin.end();
}

process.env["DATABASE_URL"] = withDatabase(templateUrl, workerDatabase);

// Uploaded files of this worker go to their own temporary folder, named after its database:
// two runs at once (on different template databases) never share one.
process.env["ATTACHMENTS_DIR"] = join(tmpdir(), `hakerl-test-attachments-${workerDatabase}`);

// Prisma 7 CLI configuration (generate, migrate, db seed, studio).
// The CLI does not load .env files on its own; dotenv does (and stays silent if no file exists).
import { existsSync } from "node:fs";

import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Local development keeps one .env in the repository root; a package-level .env wins if present.
for (const file of [".env", "../../.env"]) {
  if (existsSync(file)) config({ path: file, quiet: true });
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx src/seed.ts",
  },
  datasource: {
    // Not env("DATABASE_URL"): that helper throws when the variable is missing,
    // which would break `prisma generate` in CI and Docker builds without a database.
    url: process.env["DATABASE_URL"] ?? "",
  },
});

// Starts the API for local end-to-end runs (Playwright "webServer"): prepares its own database
// (migrations, emptied, example accounts), then runs the built API. Needs `pnpm build` first.
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { startFakeMicrosoft } from "./fake-microsoft.mjs";

// The sign-in with Microsoft (F2) goes to a stand-in on 127.0.0.1, never to Microsoft.
const microsoft = await startFakeMicrosoft(
  Number(process.env["E2E_MICROSOFT_PORT"] ?? 3199),
  `http://127.0.0.1:${process.env["E2E_PORT"] ?? "4173"}`,
);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const env = {
  ...process.env,
  NODE_ENV: "test",
  DATABASE_URL:
    process.env["E2E_DATABASE_URL"] ?? "postgresql://hakerl:hakerl@localhost:5432/hakerl_e2e",
  PORT: process.env["E2E_API_PORT"] ?? "3100",
  // Many test users sign in from one address within seconds.
  LOGIN_RATE_LIMIT: "1000",
  // Stored secrets are encrypted with a key from this value (the API key of the AI, K6).
  // A value for these tests only.
  APP_SECRET: process.env["E2E_APP_SECRET"] ?? "nur-fuer-e2e-tests-0123456789abcdef0123456789",
  // No browser test calls the real AI: a stand-in answers (rules "Sicherheit").
  AI_STUB: "1",
  // Nor does any of them send an e-mail, a push message or a message to Teams.
  DELIVERY_STUB: "1",
  MICROSOFT_LOGIN_URL: microsoft.url,
  // Uploads of the test runs stay out of the repository.
  ATTACHMENTS_DIR: process.env["E2E_ATTACHMENTS_DIR"] ?? join(tmpdir(), "hakerl-e2e-attachments"),
};

// Every run starts from the example data alone. Without this, the accounts and tasks of
// earlier runs pile up and the pages that list them get slower from run to run.
const EMPTY_ALL_TABLES = `
  DO $$ DECLARE entry record; BEGIN
    FOR entry IN
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
    LOOP
      EXECUTE format('TRUNCATE TABLE public.%I RESTART IDENTITY CASCADE', entry.tablename);
    END LOOP;
  END $$;`;
// Only a database that is named as one for these tests is ever emptied.
const ownDatabase = new URL(env.DATABASE_URL).pathname.endsWith("_e2e");

for (const step of [
  { args: ["--filter", "@hakerl/api", "exec", "prisma", "migrate", "deploy"] },
  ...(ownDatabase
    ? [
        {
          args: ["--filter", "@hakerl/api", "exec", "prisma", "db", "execute", "--stdin"],
          input: EMPTY_ALL_TABLES,
        },
      ]
    : []),
  { args: ["--filter", "@hakerl/api", "seed"] },
]) {
  const result = spawnSync("pnpm", step.args, {
    cwd: root,
    env,
    stdio: [step.input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
    ...(step.input === undefined ? {} : { input: step.input }),
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const api = spawn(process.execPath, ["apps/api/dist/main.js"], {
  cwd: root,
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => api.kill(signal));
}
api.on("exit", (code) => {
  microsoft.close();
  process.exit(code ?? 0);
});

// Command line for administration, e.g. `docker compose exec api pnpm cli admin:create ...`.
import "reflect-metadata";

import { NestFactory } from "@nestjs/core";

import { AppModule } from "./app.module.js";
import { TwoFactorService } from "./auth/two-factor.service.js";
import { runCli } from "./cli.commands.js";
import { EnvValidationError } from "./config/env.js";
import { DataExportService } from "./privacy/data-export.service.js";
import { MailTestService } from "./system/mail-test.service.js";
import { UsersService } from "./users/users.service.js";

async function main(): Promise<number> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  try {
    return await runCli(
      process.argv.slice(2),
      {
        users: app.get(UsersService),
        twoFactor: app.get(TwoFactorService),
        mailTest: app.get(MailTestService),
        dataExport: app.get(DataExportService),
      },
      {
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
      },
    );
  } finally {
    await app.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `${error instanceof EnvValidationError || error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}

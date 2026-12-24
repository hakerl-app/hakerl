import "reflect-metadata";
import { ConsoleLogger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { configureApp } from "./app.setup.js";
import { EnvValidationError, loadEnv } from "./config/env.js";
import type { Env } from "./config/env.js";
import { QueueService } from "./queue/queue.service.js";

async function bootstrap(): Promise<void> {
  // Fail fast with a readable message before Nest starts (no stack trace noise).
  let env: Env;
  try {
    env = loadEnv();
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const production = env.NODE_ENV === "production";
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // One JSON object per line on stdout in production; readable coloured text in development.
    logger: new ConsoleLogger({ json: production, colors: !production }),
  });
  configureApp(app);
  // Run onModuleDestroy/onApplicationShutdown hooks on `docker stop` (SIGTERM) and Ctrl+C, then exit
  // with code 0. process.exit is deliberate: as PID 1 in a container the default (re-raising the
  // signal) does not terminate the process, and a forgotten open handle would stall the stop.
  app.enableShutdownHooks(["SIGTERM", "SIGINT"], { useProcessExit: true });

  // Build the application first: the modules register their recurring jobs while they start.
  await app.init();
  // Background work (reminders, emptying the trash) runs in this process. Without it the app
  // would look healthy while reminders never arrive, so a queue that cannot start stops the start.
  await app.get(QueueService).start();
  await app.listen(env.PORT, "0.0.0.0");
}

await bootstrap();

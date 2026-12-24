import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaClient } from "../generated/prisma/client.js";

const logger = new Logger("PrismaService");

/**
 * Database access for the whole API. Prisma 7 has no separate query engine: queries run through
 * the `pg` driver, and the pool configured here is the only connection pool.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    const adapter = new PrismaPg(
      {
        connectionString: env.DATABASE_URL,
        max: env.DATABASE_POOL_MAX,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        application_name: "hakerl-api",
        // No machine code for single queries: with many tasks PostgreSQL would spend longer on
        // making it (75 ms) than on the query itself (docs/ENTWICKLUNG.md, "Messlauf").
        options: "-c jit=off",
      },
      {
        // Errors on idle pooled connections (e.g. a database restart) must not crash the process.
        onPoolError: (error) => {
          logger.warn(`Idle database connection failed: ${error.message}`);
        },
      },
    );
    super({ adapter });
  }

  /**
   * Fails at startup when the database is unreachable or the credentials are wrong.
   * `$connect()` alone is not enough: with a driver adapter it resolves without opening
   * a connection, so a real query has to run.
   */
  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.$queryRaw`SELECT 1`;
  }

  /** Ends the pool. Nest calls this on shutdown because shutdown hooks are enabled in main.ts. */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

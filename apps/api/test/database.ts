// Helpers for tests that talk to the real PostgreSQL test database.
import { loadEnv } from "../src/config/env.js";
import { PrismaService } from "../src/database/prisma.service.js";

/** Creates a PrismaService bound to this worker's database. Call onModuleDestroy() in afterAll. */
export function createTestPrisma(): PrismaService {
  const url = process.env["DATABASE_URL"];
  if (!url || !/_w\d+$/.test(new URL(url).pathname)) {
    throw new Error("DATABASE_URL does not point at a per-worker test database");
  }
  // Small pool: several workers share one PostgreSQL server (max_connections defaults to 100).
  return new PrismaService(loadEnv({ ...process.env, DATABASE_POOL_MAX: "3" }));
}

/** Empties every table in schema "public" except Prisma's migration history. */
export async function resetDatabase(prisma: PrismaService): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) {
    return;
  }
  const list = tables
    .map(({ tablename }) => `"public"."${tablename.replaceAll('"', '""')}"`)
    .join(", ");
  // A test that starts the real queue leaves its jobs at work for a moment; one of them may
  // hold rows the emptying waits for, and PostgreSQL ends one side as a deadlock. Again then.
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
      return;
    } catch (error) {
      const deadlock = String((error as Error | null)?.message).includes("40P01");
      if (!deadlock || attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaService } from "../src/database/prisma.service.js";
import { createTestPrisma, resetDatabase } from "./database.js";

let prisma: PrismaService;

beforeAll(async () => {
  prisma = createTestPrisma();
  await prisma.onModuleInit();
});

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.onModuleDestroy();
});

describe("test database", () => {
  it("uses the database of its own worker, cloned from the migrated template", async () => {
    const [row] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    expect(row?.db).toMatch(/_test_w\d+$/);
    const migrations = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
    expect(Number(migrations[0]?.count)).toBeGreaterThan(0);
  });

  it("stores and reads system settings as JSON", async () => {
    await prisma.systemSetting.create({ data: { key: "example", value: { enabled: true } } });
    const setting = await prisma.systemSetting.findUniqueOrThrow({ where: { key: "example" } });
    expect(setting.value).toEqual({ enabled: true });
    expect(setting.updatedAt).toBeInstanceOf(Date);
  });

  it("starts every test with empty tables", async () => {
    expect(await prisma.systemSetting.count()).toBe(0);
  });
});

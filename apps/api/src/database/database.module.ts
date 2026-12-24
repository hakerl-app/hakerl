import { Global, Module } from "@nestjs/common";

import { DatabaseHealthIndicator } from "./database.health.js";
import { PrismaService } from "./prisma.service.js";

/** Global: every feature module can inject PrismaService without importing this module. */
@Global()
@Module({
  providers: [PrismaService, DatabaseHealthIndicator],
  exports: [PrismaService],
})
export class DatabaseModule {}

import { Injectable } from "@nestjs/common";

import { HealthCheck, type HealthIndicator } from "../health/health-indicator.js";
import { PrismaService } from "./prisma.service.js";

/** Reports the database as healthy when a trivial query succeeds. */
@HealthCheck("database")
@Injectable()
export class DatabaseHealthIndicator implements HealthIndicator {
  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}

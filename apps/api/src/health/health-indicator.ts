import { DiscoveryService } from "@nestjs/core";

/**
 * A pluggable health check. Any provider in any module becomes part of GET /api/health when it
 * implements this interface and carries the `@HealthCheck('<name>')` decorator:
 *
 *   @HealthCheck('database')
 *   @Injectable()
 *   export class DatabaseHealthIndicator implements HealthIndicator {
 *     async check(): Promise<void> { await this.prisma.$queryRaw`SELECT 1`; }
 *   }
 *
 * `check()` resolves when healthy and throws (or rejects) when not.
 */
export interface HealthIndicator {
  check(): Promise<void> | void;
}

/** Marks a provider as a health indicator. The argument is the key used in the `checks` object. */
export const HealthCheck = DiscoveryService.createDecorator<string>();

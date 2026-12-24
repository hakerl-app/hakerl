import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { DiscoveryService } from "@nestjs/core";
import type { HealthReport, HealthStatus } from "@hakerl/shared";
import { HealthCheck, type HealthIndicator } from "./health-indicator.js";

const CHECK_TIMEOUT_MS = 3000;

function isHealthIndicator(value: unknown): value is HealthIndicator {
  return (
    typeof value === "object" &&
    value !== null &&
    "check" in value &&
    typeof value.check === "function"
  );
}

@Injectable()
export class HealthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(HealthService.name);
  private readonly indicators = new Map<string, HealthIndicator>();

  constructor(private readonly discovery: DiscoveryService) {}

  onApplicationBootstrap(): void {
    for (const wrapper of this.discovery.getProviders({ metadataKey: HealthCheck.KEY })) {
      const name = this.discovery.getMetadataByDecorator(HealthCheck, wrapper);
      const instance: unknown = wrapper.instance;
      if (!name || !isHealthIndicator(instance)) {
        throw new Error(
          `@HealthCheck provider "${String(wrapper.name)}" needs a name and a check() method`,
        );
      }
      if (this.indicators.has(name)) {
        throw new Error(`Duplicate health check name "${name}"`);
      }
      this.indicators.set(name, instance);
    }
  }

  async getReport(): Promise<HealthReport> {
    const entries = await Promise.all(
      [...this.indicators].map(async ([name, indicator]): Promise<[string, HealthStatus]> => {
        try {
          await this.runWithTimeout(indicator);
          return [name, "ok"];
        } catch (error) {
          // Details go to the log only: the endpoint is public and must not leak internals.
          this.logger.warn(
            `Health check "${name}" failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          return [name, "error"];
        }
      }),
    );
    const checks = Object.fromEntries(entries);
    const healthy = entries.every(([, status]) => status === "ok");
    return { status: healthy ? "ok" : "error", checks };
  }

  private async runWithTimeout(indicator: HealthIndicator): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`timed out after ${CHECK_TIMEOUT_MS} ms`));
      }, CHECK_TIMEOUT_MS);
    });
    try {
      await Promise.race([Promise.resolve().then(() => indicator.check()), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}

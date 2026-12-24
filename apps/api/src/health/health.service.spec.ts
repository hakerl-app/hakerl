import { Injectable } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { HealthCheck, type HealthIndicator } from "./health-indicator.js";
import { HealthService } from "./health.service.js";

@Injectable()
class Flag {
  healthy = true;
}

@HealthCheck("flag")
@Injectable()
class FlagIndicator implements HealthIndicator {
  // Constructor injection by type: only works when the test transform emits decorator metadata.
  constructor(private readonly flag: Flag) {}

  check(): void {
    if (!this.flag.healthy) {
      throw new Error("flag is down");
    }
  }
}

async function createService(providers: (new (...args: never[]) => unknown)[] = []) {
  const moduleRef = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [HealthService, ...providers],
  }).compile();
  await moduleRef.init();
  return moduleRef;
}

describe("HealthService", () => {
  it("reports ok without any indicator", async () => {
    const moduleRef = await createService();
    await expect(moduleRef.get(HealthService).getReport()).resolves.toEqual({
      status: "ok",
      checks: {},
    });
  });

  it("discovers decorated indicators and reflects their state", async () => {
    const moduleRef = await createService([Flag, FlagIndicator]);
    const service = moduleRef.get(HealthService);

    await expect(service.getReport()).resolves.toMatchObject({
      status: "ok",
      checks: { flag: "ok" },
    });

    moduleRef.get(Flag).healthy = false;
    await expect(service.getReport()).resolves.toMatchObject({
      status: "error",
      checks: { flag: "error" },
    });
  });
});

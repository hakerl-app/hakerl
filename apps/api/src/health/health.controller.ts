import { Controller, Get, Header, ServiceUnavailableException } from "@nestjs/common";
import type { HealthReport } from "@hakerl/shared";

import { Public } from "../auth/auth.decorators.js";
import { HealthService } from "./health.service.js";

/** Needed by Docker and monitoring without a sign-in; reveals nothing but the state. */
@Public()
@Controller("health")
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async getHealth(): Promise<HealthReport> {
    const report = await this.health.getReport();
    if (report.status !== "ok") {
      // The report itself is the response body, with status 503.
      throw new ServiceUnavailableException(report);
    }
    return report;
  }
}

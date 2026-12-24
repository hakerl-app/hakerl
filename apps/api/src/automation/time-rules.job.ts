import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { TimeRulesService } from "./time-rules.service.js";

/** Name of the job that looks at the rules by time. */
export const TIME_RULES_JOB = "time-rules";

/** Looks at the rules by time (E6) every hour. Tests call TimeRulesService.check(). */
@Injectable()
export class TimeRulesJob implements OnModuleInit {
  private readonly logger = new Logger(TimeRulesJob.name);

  constructor(
    private readonly rules: TimeRulesService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: TIME_RULES_JOB,
      cron: "0 * * * *",
      expireInSeconds: 900,
      run: async () => {
        const noted = await this.rules.check();
        if (noted > 0) this.logger.log(`Rules by time: ${String(noted)} run(s) to carry out`);
      },
    });
  }
}

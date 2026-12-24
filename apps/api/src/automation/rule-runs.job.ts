import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { RULE_RUNS_JOB } from "./rule-events.js";
import { RuleRunsService } from "./rule-runs.service.js";

/**
 * Carries out the runs of rules (E3) soon after a change and once a minute. Tests call
 * RuleRunsService.run().
 */
@Injectable()
export class RuleRunsJob implements OnModuleInit {
  private readonly logger = new Logger(RuleRunsJob.name);

  constructor(
    private readonly runs: RuleRunsService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: RULE_RUNS_JOB,
      cron: "* * * * *",
      expireInSeconds: 300,
      run: async () => {
        const pass = await this.runs.run();
        if (pass.ran + pass.left > 0) {
          this.logger.log(`Rules: carried out ${String(pass.ran)}, left out ${String(pass.left)}`);
        }
      },
    });
  }
}

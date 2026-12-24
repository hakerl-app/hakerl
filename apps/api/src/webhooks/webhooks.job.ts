import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { WebhookDeliveriesService } from "./webhook-deliveries.service.js";
import { WEBHOOK_DELIVERIES_JOB } from "./webhook-events.js";

/** Name of the job that deletes old deliveries. */
export const WEBHOOK_PURGE_JOB = "webhook-purge";

/**
 * Sends what waits for webhooks once a minute and soon after a change (F5), and deletes
 * deliveries older than 30 days once a night. Tests call WebhookDeliveriesService.run().
 */
@Injectable()
export class WebhooksJob implements OnModuleInit {
  private readonly logger = new Logger(WebhooksJob.name);

  constructor(
    private readonly deliveries: WebhookDeliveriesService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: WEBHOOK_DELIVERIES_JOB,
      cron: "* * * * *",
      expireInSeconds: 120,
      run: async () => {
        const run = await this.deliveries.run();
        if (run.sent + run.failed + run.retried > 0) {
          this.logger.log(
            `Webhooks: sent ${String(run.sent)}, left out ${String(run.dropped)}, ` +
              `to try again ${String(run.retried)}, given up ${String(run.failed)}`,
          );
        }
      },
    });
    this.queue.every({
      name: WEBHOOK_PURGE_JOB,
      // Minute 41 of the night: away from the full hour and from the other tidy-ups.
      cron: "41 3 * * *",
      expireInSeconds: 600,
      run: async () => {
        const count = await this.deliveries.purge();
        if (count > 0) this.logger.log(`Removed ${String(count)} old webhook deliveries`);
      },
    });
  }
}

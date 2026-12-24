import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { LiveEventsService } from "../live/live-events.service.js";
import { QueueService } from "../queue/queue.service.js";
import { DeliveriesService } from "./deliveries.service.js";
import { TeamsOutbox } from "./teams-outbox.js";

/** Name of the queue that sends e-mails and push messages. */
export const CHANNEL_DELIVERIES_JOB = "channel-deliveries";

/**
 * Sends what waits for e-mail, push and the Teams channels once a minute, and right after new
 * notifications have
 * committed. Asking for a run while one waits or runs adds nothing; a refused request is no
 * error, the minute catches up. Tests call DeliveriesService.run() themselves.
 */
@Injectable()
export class DeliveriesJob implements OnModuleInit {
  private readonly logger = new Logger(DeliveriesJob.name);

  constructor(
    private readonly deliveries: DeliveriesService,
    private readonly teams: TeamsOutbox,
    private readonly queue: QueueService,
    private readonly live: LiveEventsService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: CHANNEL_DELIVERIES_JOB,
      cron: "* * * * *",
      expireInSeconds: 120,
      run: async () => {
        const run = await this.deliveries.run();
        // The second part: the reports for the Teams channels of the projects (D10).
        const reports = await this.teams.run();
        if (reports > 0) this.logger.log(`Sent ${String(reports)} report(s) to Teams`);
        if (run.sent + run.failed > 0) {
          this.logger.log(
            `Sent ${String(run.sent)}, left out ${String(run.skipped)}, ` +
              `to try again ${String(run.retried)}, given up ${String(run.failed)}`,
          );
        }
      },
    });
    this.live.afterNotifications(() => {
      this.queue.trigger(CHANNEL_DELIVERIES_JOB).catch(() => undefined);
    });
  }
}

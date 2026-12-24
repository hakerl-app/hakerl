import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { RemindersService } from "./reminders.service.js";

/** Name of the queue that delivers due reminders. */
export const REMINDERS_DUE_JOB = "reminders-due";

/**
 * Delivers due reminders once a minute (A4). After a pause of the server the first run takes
 * everything that came due in the meantime. Tests call RemindersService.deliverDue() themselves.
 */
@Injectable()
export class RemindersDelivery implements OnModuleInit {
  private readonly logger = new Logger(RemindersDelivery.name);

  constructor(
    private readonly reminders: RemindersService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: REMINDERS_DUE_JOB,
      cron: "* * * * *",
      expireInSeconds: 120,
      run: async () => {
        const sent = await this.reminders.deliverDue();
        if (sent > 0) this.logger.log(`Delivered ${sent} reminder(s)`);
      },
    });
  }
}

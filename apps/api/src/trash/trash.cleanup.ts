import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { TrashService } from "./trash.service.js";

/** Name of the queue that empties the trash. */
export const TRASH_PURGE_JOB = "trash-purge";

/**
 * Empties the trash of tasks whose 30 days are over (A13): a recurring job of the background
 * queue, once an hour. Tests call TrashService.purgeExpired() themselves.
 */
@Injectable()
export class TrashCleanup implements OnModuleInit {
  private readonly logger = new Logger(TrashCleanup.name);

  constructor(
    private readonly trash: TrashService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: TRASH_PURGE_JOB,
      // Minute 17 of every hour: away from the full hour, when other jobs tend to run.
      cron: "17 * * * *",
      expireInSeconds: 600,
      run: async () => {
        const count = await this.trash.purgeExpired();
        if (count > 0) this.logger.log(`Deleted ${count} task(s) from the trash for good`);
        const notes = await this.trash.purgeExpiredNotes();
        if (notes > 0) this.logger.log(`Deleted ${notes} note(s) from the trash for good`);
      },
    });
  }
}

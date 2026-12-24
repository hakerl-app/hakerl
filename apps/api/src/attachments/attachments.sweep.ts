import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { AttachmentsService } from "./attachments.service.js";

/** Name of the queue that removes files without an attachment. */
export const ATTACHMENTS_SWEEP_JOB = "attachments-sweep";

/** Removes orphaned files from the attachments folder once a night. */
@Injectable()
export class AttachmentsSweep implements OnModuleInit {
  private readonly logger = new Logger(AttachmentsSweep.name);

  constructor(
    private readonly attachments: AttachmentsService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: ATTACHMENTS_SWEEP_JOB,
      // 03:41 UTC: at night in Europe, away from the full hour.
      cron: "41 3 * * *",
      expireInSeconds: 900,
      run: async () => {
        const count = await this.attachments.sweepOrphans();
        if (count > 0) this.logger.log(`Removed ${count} file(s) without an attachment`);
      },
    });
  }
}

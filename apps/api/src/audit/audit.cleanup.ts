import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { AuditService } from "./audit.service.js";

/** Name of the queue that thins out the audit log. */
export const AUDIT_PURGE_JOB = "audit-purge";

/**
 * Removes entries of the audit log older than 365 days (I5): a recurring job of the
 * background queue, once a day. Tests call AuditService.purgeExpired() themselves.
 */
@Injectable()
export class AuditCleanup implements OnModuleInit {
  private readonly logger = new Logger(AuditCleanup.name);

  constructor(
    private readonly audit: AuditService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: AUDIT_PURGE_JOB,
      // 03:53 every night: away from the full hour and from the other nightly jobs.
      cron: "53 3 * * *",
      expireInSeconds: 600,
      run: async () => {
        const count = await this.audit.purgeExpired();
        if (count > 0) this.logger.log(`Removed ${count} old entries of the audit log`);
      },
    });
  }
}

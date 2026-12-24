import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { QueueService } from "../queue/queue.service.js";
import { MailInboxFetchService } from "./mail-inbox-fetch.service.js";

export const MAIL_INBOX_JOB = "mail-inbox";

/** Fetches the mailbox for tasks by e-mail once a minute (F6). Tests call the service. */
@Injectable()
export class MailInboxJob implements OnModuleInit {
  private readonly logger = new Logger("MailInbox");

  constructor(
    private readonly fetch: MailInboxFetchService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: MAIL_INBOX_JOB,
      cron: "* * * * *",
      expireInSeconds: 300,
      run: async () => {
        const run = await this.fetch.run();
        const dropped = Object.values(run?.dropped ?? {}).reduce((sum, count) => sum + count, 0);
        if (run && run.created + dropped > 0) {
          this.logger.log(
            `Mailbox: ${String(run.created)} tasks made, ${String(dropped)} mails dropped`,
          );
        }
      },
    });
  }
}

import { Module } from "@nestjs/common";

import { AttachmentsModule } from "../attachments/attachments.module.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { MailAddressController } from "./mail-address.controller.js";
import { MailAddressService } from "./mail-address.service.js";
import { MailInboxController } from "./mail-inbox.controller.js";
import { MailInboxFetchService } from "./mail-inbox-fetch.service.js";
import { MailInboxJob } from "./mail-inbox.job.js";
import { MailInboxSettingsService } from "./mail-inbox-settings.service.js";
import { MailIntakeService } from "./mail-intake.service.js";
import { ImapMailbox, Mailbox, MemoryMailbox } from "./mailbox.js";

/**
 * Tasks by e-mail (F6, spec 4.21). With DELIVERY_STUB=1 an empty mailbox in memory
 * takes the place of the IMAP server; never in production.
 */
@Module({
  imports: [TasksModule, AttachmentsModule, LiveEventsModule],
  controllers: [MailAddressController, MailInboxController],
  providers: [
    MailInboxSettingsService,
    MailIntakeService,
    MailAddressService,
    MailInboxFetchService,
    MailInboxJob,
    {
      provide: Mailbox,
      inject: [ENV],
      useFactory: (env: Env): Mailbox =>
        env.DELIVERY_STUB === "1" ? new MemoryMailbox() : new ImapMailbox(),
    },
  ],
  exports: [MailInboxSettingsService, MailIntakeService, MailAddressService],
})
export class MailInboxModule {}

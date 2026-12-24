import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { ChannelsModule } from "../channels/channels.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationEventsModule } from "../notifications/notification-events.module.js";
import { BackupService } from "./backup.service.js";
import { MailTestService } from "./mail-test.service.js";
import { SystemSettingsModule } from "./system-settings.module.js";
import { SystemController } from "./system.controller.js";
import { UpdateController } from "./update.controller.js";
import { UpdateService } from "./update.service.js";

/** Einstellungen → System: the address of the app, the mail server, the test mail and updates. */
@Module({
  imports: [
    AuthModule,
    SystemSettingsModule,
    ChannelsModule,
    NotificationEventsModule,
    LiveEventsModule,
  ],
  controllers: [SystemController, UpdateController],
  providers: [BackupService, MailTestService, UpdateService],
  exports: [MailTestService],
})
export class SystemModule {}

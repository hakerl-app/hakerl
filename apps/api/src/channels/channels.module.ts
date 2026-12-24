import { Module } from "@nestjs/common";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { SystemSettingsModule } from "../system/system-settings.module.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import { DeliveriesJob } from "./deliveries.job.js";
import { DeliveriesService } from "./deliveries.service.js";
import { DigestService } from "./digest.service.js";
import { Mailer, PushSender, TeamsSender } from "./senders.js";
import { HttpTeamsSender } from "./http-teams-sender.js";
import { SmtpMailer } from "./smtp-mailer.js";
import { TeamsChannelController } from "./teams-channel.controller.js";
import { TeamsOutbox } from "./teams-outbox.js";
import { TeamsWebhooks } from "./teams-webhooks.js";
import { WebPushSender } from "./web-push-sender.js";
import { StubMailer, StubPushSender, StubTeamsSender } from "./stub-senders.js";

/**
 * The channels beside the app (D4, D5, D10): the senders and the job that hands notifications
 * to them. With DELIVERY_STUB=1 the stand-ins take the place of the senders; never in
 * production (loadEnv refuses it).
 */
@Module({
  imports: [LiveEventsModule, SystemSettingsModule, NotificationsModule, ProjectsModule],
  controllers: [TeamsChannelController],
  providers: [
    {
      provide: Mailer,
      inject: [ENV, SystemSettingsService],
      useFactory: (env: Env, system: SystemSettingsService): Mailer =>
        env.DELIVERY_STUB === "1" ? new StubMailer() : new SmtpMailer(system),
    },
    {
      provide: PushSender,
      inject: [ENV, SystemSettingsService],
      useFactory: (env: Env, system: SystemSettingsService): PushSender =>
        env.DELIVERY_STUB === "1" ? new StubPushSender() : new WebPushSender(system),
    },
    {
      provide: TeamsSender,
      inject: [ENV],
      useFactory: (env: Env): TeamsSender =>
        env.DELIVERY_STUB === "1" ? new StubTeamsSender() : new HttpTeamsSender(),
    },
    DeliveriesService,
    DeliveriesJob,
    DigestService,
    TeamsWebhooks,
    TeamsOutbox,
  ],
  exports: [DeliveriesService, Mailer, PushSender, TeamsSender],
})
export class ChannelsModule {}

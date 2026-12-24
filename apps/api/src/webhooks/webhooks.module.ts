import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { WebhookDeliveriesService } from "./webhook-deliveries.service.js";
import { WebhookEventsModule } from "./webhook-events.module.js";
import { WebhookSecrets } from "./webhook-secrets.js";
import { HttpWebhookSender, StubWebhookSender, WebhookSender } from "./webhook-sender.js";
import { WebhooksController, WebhookSettingsController } from "./webhooks.controller.js";
import { WebhooksJob } from "./webhooks.job.js";
import { WebhooksService } from "./webhooks.service.js";

/** Webhooks (F5): settings, the own webhooks and their deliveries. */
@Module({
  imports: [AuthModule, ProjectsModule, WebhookEventsModule, LiveEventsModule],
  controllers: [WebhooksController, WebhookSettingsController],
  providers: [
    WebhookSecrets,
    WebhooksService,
    WebhookDeliveriesService,
    WebhooksJob,
    {
      provide: WebhookSender,
      inject: [ENV],
      // DELIVERY_STUB=1: a stand-in that sends nothing (tests, trying Hakerl out).
      useFactory: (env: Env): WebhookSender =>
        env.DELIVERY_STUB === "1" ? new StubWebhookSender() : new HttpWebhookSender(),
    },
  ],
  exports: [WebhookDeliveriesService],
})
export class WebhooksModule {}

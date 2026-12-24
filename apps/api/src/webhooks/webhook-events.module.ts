import { Module } from "@nestjs/common";

import { WebhookEvents } from "./webhook-events.js";
import { WebhookSettingsService } from "./webhook-settings.service.js";

/**
 * What writes webhook events (F5), for the history and the making of projects. Depends on
 * nothing but the database and the queue, so that tasks and projects can import it.
 */
@Module({
  providers: [WebhookSettingsService, WebhookEvents],
  exports: [WebhookSettingsService, WebhookEvents],
})
export class WebhookEventsModule {}

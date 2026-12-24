import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationsService } from "./notifications.service.js";

/**
 * Storing notifications (D3). A module of its own that imports only the live events (which
 * import nothing of the features), so that every feature that causes an event (tasks,
 * comments, projects) can use it.
 */
@Module({
  imports: [LiveEventsModule],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationEventsModule {}

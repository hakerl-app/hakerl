import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { DueNotices } from "./due-notices.js";
import { NotificationEventsModule } from "./notification-events.module.js";
import { NotificationsController } from "./notifications.controller.js";

/**
 * Notifications in the app (D3): the list at the bell, the counter and the switches, and the
 * daily check for due tasks.
 */
@Module({
  imports: [ProjectsModule, NotificationEventsModule, LiveEventsModule],
  controllers: [NotificationsController],
  providers: [DueNotices],
  exports: [DueNotices],
})
export class NotificationsModule {}

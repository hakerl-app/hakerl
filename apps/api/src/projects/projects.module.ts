import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationEventsModule } from "../notifications/notification-events.module.js";
import {
  AdminProjectsController,
  InboxController,
  ProjectsController,
} from "./projects.controller.js";
import { ProjectsService } from "./projects.service.js";
import { WebhookEventsModule } from "../webhooks/webhook-events.module.js";

@Module({
  imports: [NotificationEventsModule, LiveEventsModule, WebhookEventsModule],
  controllers: [ProjectsController, InboxController, AdminProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}

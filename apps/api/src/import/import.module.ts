import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { WebhookEventsModule } from "../webhooks/webhook-events.module.js";
import { ImportController } from "./import.controller.js";
import { ImportService } from "./import.service.js";

/** Import of a project from Planner or Trello (F3). */
@Module({
  imports: [ProjectsModule, LiveEventsModule, WebhookEventsModule],
  controllers: [ImportController],
  providers: [ImportService],
})
export class ImportModule {}

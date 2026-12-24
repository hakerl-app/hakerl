import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { TemplatesController } from "./templates.controller.js";
import { TemplatesService } from "./templates.service.js";
import { WebhookEventsModule } from "../webhooks/webhook-events.module.js";

@Module({
  imports: [ProjectsModule, TasksModule, LiveEventsModule, WebhookEventsModule],
  controllers: [TemplatesController],
  providers: [TemplatesService],
})
export class TemplatesModule {}

import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationEventsModule } from "../notifications/notification-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { CommentsController } from "./comments.controller.js";
import { CommentsService } from "./comments.service.js";

@Module({
  imports: [TasksModule, ProjectsModule, NotificationEventsModule, LiveEventsModule],
  controllers: [CommentsController],
  providers: [CommentsService],
  exports: [CommentsService],
})
export class CommentsModule {}

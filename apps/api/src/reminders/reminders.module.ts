import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { RemindersController } from "./reminders.controller.js";
import { RemindersDelivery } from "./reminders.delivery.js";
import { RemindersService } from "./reminders.service.js";

@Module({
  imports: [TasksModule, ProjectsModule, LiveEventsModule],
  controllers: [RemindersController],
  providers: [RemindersService, RemindersDelivery],
  exports: [RemindersService],
})
export class RemindersModule {}

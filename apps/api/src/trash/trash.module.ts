import { Module } from "@nestjs/common";

import { AttachmentsModule } from "../attachments/attachments.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { TrashCleanup } from "./trash.cleanup.js";
import { TrashController } from "./trash.controller.js";
import { TrashService } from "./trash.service.js";

@Module({
  imports: [ProjectsModule, TasksModule, AttachmentsModule, LiveEventsModule],
  controllers: [TrashController],
  providers: [TrashService, TrashCleanup],
})
export class TrashModule {}

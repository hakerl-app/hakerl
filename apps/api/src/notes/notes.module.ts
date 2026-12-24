import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { NotesController } from "./notes.controller.js";
import { NotesService } from "./notes.service.js";

@Module({
  imports: [TasksModule, ProjectsModule, LiveEventsModule],
  controllers: [NotesController],
  providers: [NotesService],
})
export class NotesModule {}
